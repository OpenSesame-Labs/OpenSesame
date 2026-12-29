# @opensesame/pages

The OpenSesame app — an installable PWA. One build, one deployment shape: GitHub
Pages serves the static app; Vercel serves the same build plus its relay
functions (`api/`, from `server/`) on the same origin ([`vercel.json`](vercel.json),
[relay README](server/README.md)). Both hosts write the deployment's endpoints
with the same script, `scripts/write-runtime-config.mjs`.

GitHub Pages cannot host the Host or Identity APIs, and the app is complete
without them ([ADR 0090](../../docs/adr/0090-static-frontend-complete-without-backend.md));
it no longer speaks Host, bar the bounded exceptions that amend
[ADR 0128](../../docs/adr/0128-pages-without-host.md).
It is a sealed **Vault** for human items plus the sections below, most of them optional.
Agents never call `getSecret()`.

A new vault requires a **passkey** (WebAuthn PRF, ADR 0235). Existing vaults can still open with an enrolled password, PIN or recovery key, with optional authenticator MFA after primary unlock. Credentials are not stored. A reload or a cold link asks again.

## Rails

| Section | What it does |
| --- | --- |
| **Vault** | Core. Accounts and their login methods, passkeys, cards, notes. Generator, TOTP, folders, import and export. Not a service. |
| **Connections** | Optional (`connectors.external`). Connectors by reference: the embedded catalogue, Vercel Connect authorizations, a GitHub App registered from this browser, and keys or configurations sealed on this device. |
| **Access** | Optional (`access.authority`). Grants, Requests, Sessions, Connectors, Resources and Policies. |
| **Identity** | Optional (`identity.local-iam`). This device as an identity host: Applications and Devices, plus the tabs other capabilities add (People, Agents, Providers, Organizations). |
| **Wallet** | Optional (`wallet.spending`). Budgets, payment methods and spending passes. |
| **Activity** | Always on (`activity.log`). The sealed trail of consequential events. |
| **Settings** | Core. General, Keybindings, Security (unlock methods), Vaults, Capabilities (the switches, connector tiles and the Endpoints panel) and Danger. |

Static-site sign-in is `@opensesame/static-auth`, not a section. Pages serves
its immutable, SRI-pinned artifacts from `public/static-auth/<version>/`
(`opensesame-auth.min.js` with a `.sha384` sidecar and `manifest.json`);
the root `public/auth.js` is the deprecated loopback-only alias, and the
`identity.site-broker` module serves the `/broker/authorize` popup for approved
relying sites. A relying party pins a profile in its own configuration and
calls `OpenSesame.signIn`; listen for `opensesame:signed_in`. The profiles,
the `hosted_identity` configuration and the distribution rules are in the
[`@opensesame/static-auth` README](../../packages/static-auth/README.md) and
[Pages origin](../../docs/operators/pages-origin.md); a runnable example is
[`examples/static-rp`](../../examples/static-rp).

## Setup suggestions

An unlocked personal vault can offer one inline link beside a task. Following
the link takes you to the relevant setting. You choose whether to turn anything
on, connect a service or install software. In the command bar, Escape returns
you to your text. Opening or dismissing a suggestion hides that topic on this
device. In **Settings › General › Guided tours**, choose **Only when I ask**
to stop proactive help, **Pause tips until reload** for a break, or **Offer
tours and recommendations again** to reset your answers.

| Where you are | What the link helps you do |
| --- | --- |
| A command the input didn't understand, or command help | Turn on AI assistance on a browser with a built-in language model |
| Saved a password or secret, imported items, or exported an encrypted copy | Choose an encrypted backup destination, starting with Connections if needed |
| Copied a complete password from the list, the detail page or a command | Set up the [Chrome extension](../browser-extension-autofill/README.md#build-and-install) on a computer that supports pairing |
| Updated a website password | Check whether a remote browser can help with future password changes |
| Reviewed password health | Turn on breach checks |
| Saved a payment card or bank account | Set spending limits in Wallet |
| Copied both the link and code for a portable share | Open live sharing and choose which items to share while the tab stays open |
| Reviewed recovery codes | Set up trusted contacts |
| Completed a local access request action | Get local notifications about waiting requests |
| Opened an item whose type is missing | Find installable item types |
| Opened Integrations with Connections off | Enable service setup |

The same rules cover a site's **Save in OpenSesame** action. A default backup
provider without a destination still needs setup. A paused backup is left alone.
If you already selected a backup service, the setup link takes you to its row
so you can finish connecting it. The other services stay available.
Copying a username, code, token or part of a password never triggers autofill.
If a password includes a part you add yourself, the detail page labels the
saved part and Password health counts it as unchecked.
The command bar checks browser support without sending input, downloading a
model or starting a session. After enabling **Password reset**, open **Remote
browser and AI setup** to check what you still need before trying a reset.
Starting a change also requires approval for this browser to request password
changes from the computer running OpenSesame. If it lacks that permission,
change the password on the website and update the saved copy in your vault.
An explicit reset request still explains any missing step when suggestions are
muted.

At most two different topics appear per unlock. Restoring hidden topics keeps
this limit and leaves topics already shown quiet until the next unlock.
Ignoring an inline link saves nothing. Opening or dismissing it records
only the topic in this device's sealed guidance settings.
Suggestions stay out of setup and sign-in, guest and decoy vaults, active
guides, approval prompts, destructive actions and failed operations. Settings
remain available directly. The extension, command-line tools and other clients
keep their own installation and permission flows.

### Check setup and first use locally

With the standard Pages build and Playwright Chromium installed, run
`npm run verify:setup-suggestions -w @opensesame/pages`. Each walk uses a
new test vault. The checks simulate the browser's optional AI model, return
test responses for breach and two-step sign-in lookups, and use a virtual
authenticator. They stop at the GitHub App options for backups and verify that
a browser without approval gets manual instructions for password changes.
Run `npm run verify:github-app-browser -w @opensesame/pages` with the local
test build for backup and restore against a test service.

The autofill setup walk needs the local development profile. Run
`npm run build:secret-backends-verify -w @opensesame/pages`, then
`npm run verify:setup-suggestions -w @opensesame/pages -- --loopback`.
This checks the handoff to the installation guide and plugin pairing field.
The [extension tests](../browser-extension-autofill/README.md) exercise
authorizing a site, pairing Chrome and filling a field.

## Browser network transport

[Network boot](../../packages/app-core/src/lib/network-boot.ts) installs the
[transport](../../packages/app-core/src/lib/network-transport.ts) before app
and worker code captures browser APIs. Each realm has its own policy.
The default sends requests directly and exports no telemetry.

- Set `transport` in trusted build code for a proxy or test adapter. Preserve
  destination, local address space, redirect, abort and credential rules.
- HTTP middleware runs outermost first. Call `next` to avoid recursion.
  `retryTransientRead` can retry selected anonymous GET/HEAD reads once on
  502, 503 or 504 without request headers, body or Retry-After response.
  Leave writes and authentication ceremonies single-shot.
- `subscribeNetwork(listener)` reports status, outcome and time to headers.
  `subscribeNativeNetwork(listener)` reports invocations. Both return cleanup
  functions. A page and worker may report the same logical read.
- Supply `constructors` for workers, sockets, WebRTC, EventSource, WebTransport
  and XHR. Other adapters include `sendBeacon`, `open`, `registerServiceWorker`
  and `updateServiceWorker`.
- Each isolated SDK worker installs a private transport before loading the SDK.
  This covers pinned WASM. Password managers keep their owner channels and
  the tailnet worker checks destinations before HTTP or socket dispatch.
- The controlling service worker routes native subresources and local form
  navigations after SAML and share-target handling. Foreign resources and form
  bodies stay out of the release cache. First navigation, pre-control loads,
  cross-origin navigations, redirects, protocol internals and automatic worker
  updates remain under browser control.

### Required network checks

Build with `VITE_BASE=/OpenSesame/`, set `PLAYWRIGHT_CHROMIUM` to Chrome or
Chromium and run `npm run verify:network:ci` at the root. The affected Pages
build runs this even on cache hits. Failure blocks TypeScript and Bundle budgets.

[Limits](scripts/lib/network-budgets.mjs) count server transfers during setup,
seven sections, lock, unlock and idle. Expect one config read per document,
one graph per release and zero warmed section, unlock or idle transfers.
Cold boot includes the offline navigation snapshot, settings tree, shared
vault chunks and the separate setup, sign-in and join assets.
Isolation may reload the page and lock may check for worker updates.
Native image and isolated SDK worker probes run after measurement.

Routed static, auth, import and reset journeys count every request with caching
disabled. Each journey also caps fetches independently of scripts cancelled
on navigation. Only the mocked broker may go off-origin. A missing journey, detected
bypass or one excess request fails the run. Document intentional budget changes.

### Refresh behavior

- Tailnet administration refreshes on pairing changes, local actions, manual
  refresh, return to the tab and reconnect. While paired, visible and online,
  it also checks for remote changes 60 seconds after a read finishes.
- Pending CLI approvals, open takeover runs and installed surrogate-proxy
  notices have visible, online fallback checks. A loopback CLI daemon remains
  available offline. Reset notices subscribe to
  the local job tracker and check the host only while jobs are outstanding.
- Consent uses the callback message and return to the tab. A missed callback
  has a bounded wait with increasing delays between reads.
- Configured background features such as mailbox scanning, GitHub backup
  checks and paired drive sync have their own schedules. The local vault
  test does not enable these providers.
- In development the page snapshot probe runs on the
  `opensesame:agent-page` window event.

## Cryptography

- Primary unlock peers: master password → PBKDF2-SHA256 (600,000 iterations, OWASP
  2023 floor) → AES-GCM wrap of the vault key; PIN → the same derivation at
  1,200,000 iterations with its own salt; or WebAuthn PRF → HKDF → AES-GCM wrap.
- Optional TOTP MFA runs after any primary unwrap; the authenticator seed is sealed under
  the vault key.
- Removing a master password drops its wrap; items are never re-encrypted. Passkey and
  PIN wraps stay enrolled.
- The item collection is sealed with AES-256-GCM under the vault key and written to OPFS as
  ciphertext. A fresh 96-bit nonce per write; the GCM tag detects tampering and doubles as the
  credential check.
- The vault key is held in memory for the unlocked session as a non-extractable
  `CryptoKey`; enrolling extra wraps uses a private raw copy that is wiped on lock.
  Locking drops it. The sealed body lives in OPFS, and any value the app keeps in
  `localStorage` or `sessionStorage` is sealed under the device key
  ([ADR 0149](../../docs/adr/0149-nothing-stored-in-the-clear.md)).
- TOTP codes are computed in-page from the stored seed (RFC 6238, verified against the
  specification's own test vectors).
- The password health report runs entirely locally. Breach checks are a separate,
  optional capability (`vault.security-checks`): on a press of its key, five hex
  characters of each password's SHA-1 go to Have I Been Pwned's range API.

Another way in is a key the person keeps — a shown-once recovery key, an age
identity or a passkey capsule, enrolled as a protector. Without one, a lost
passkey or PIN strands the vault, and no server can open it.

## Connections are the exception to everything above

Every other section is about a store this device can open and a server cannot. A
connection made through Vercel Connect inverts that, deliberately.

It is a third-party authorization — a GitHub or Slack or Google grant — held by
Vercel Connect rather than by the vault. It has to be: renewing an access token
has to happen while the browser is closed. So the Connections section is a
control surface over state it does not hold. Pages reaches Connect through the
app's own relay (`/api/connect/*`, [relay README](server/README.md)) or the
Connect API with a session token sealed in the vault; a key or a configuration
for a provider with no Connect road is sealed on this device instead (a device
connector, [ADR 0151](../../docs/adr/0151-connector-pages-act-on-the-roads-a-device-has.md)).
A form whose road is closed is not drawn.

What holds regardless: no relay route reads a token back to the browser. Connector
rows are reduced to the fields the catalogue maps (names, service, timestamps,
granted scope names), `authorize` passes on Connect's authorization reply, and
`token-check` answers a fingerprint, expiry and scopes, never the token. The flow is:
pick a provider → approve on the provider's own consent screen in a popup → the
connection goes `active` → bind it to a person or agent with a share grant
(Access › Connectors). The embedded catalogue stays browsable with no backend.

The Host plane's broker contract is in `docs/architecture/connection-broker.md` and
its reasoning in ADR 0032; what Pages does on each road is ADR 0151.

## Importing from another password manager

The **Import** key in the vault's path strip (beside **+** New item) opens the file picker,
and the file chosen opens an import sheet beside the list that reads it and merges it into
the sealed body. The file is parsed in the tab with the File API; nothing is uploaded, and no
parsed value reaches plaintext storage on the way in. The key and the sheet belong to the
always-on `vault.interop-formats` capability (`src/modules/vault.interop-formats/`).

A device with no vault yet has the same road on its **create page**, **Import passwords**: a backup (`opensesame-offline-backup-….json`) or a `.env` file is held, unread,
while the vault is made, and the same sheet then opens on it by itself
(ADR 0188). An encrypted backup is opened by its own unlock — its PIN, passkey or master
password — whichever the new vault was sealed with.

| Product | Formats | Notes |
| --- | --- | --- |
| Bitwarden | `.json`, `.csv` | JSON keeps folders, item types, per-URI match rules, and the hidden flag on custom fields. Identities become notes, since there is no identity type here. |
| 1Password | `.1pux`, `.csv` | The archive is unzipped in-page with `DecompressionStream`. Vaults become folders; typed section fields, TOTP, and cards are reassembled. |
| Chrome, Edge, Brave, Opera | `.csv` | One schema across every Chromium browser. |
| Safari / Apple Passwords | `.csv` | Includes `OTPAuth`. |
| Firefox | `.csv` | No titles in the format, so items are named after the host. |
| LastPass | `.csv` | The `http://sn` sentinel becomes a note; typed secure notes unpack into fields. |
| KeePassXC, KeePass 2.x | `.csv` | Two different schemas from one product. |
| Dashlane | `.csv` | Exports one file per item type; import each in turn. |
| NordPass | `.csv` | Logins, cards, and notes share one file. |
| Enpass | `.json` | Trashed items are skipped; attachments, which the JSON carries inline, are left behind with a warning. |
| Proton Pass | `.json` | Vaults become folders; aliases become notes. |
| KeePass / KeePassXC | `.kdbx` | Decrypted in the tab with the master password, which is used for that one read and never kept. |
| FIDO CXF | `.json` | Credential Exchange Format, including passkeys. |
| OpenSesame | `.json` | An encrypted backup from the Export key, restored with the unlock it names (master password, passkey or PIN); items this vault already holds are left alone. |
| Any `.env` | `.env` | `KEY=value` lines become secrets, gathered in one folder. |
| Anything else | `.csv` | Columns matched by meaning, with unclaimed ones kept as fields. |

Detection is structural, by header set or JSON shape, and can be overridden by hand. Before
anything is written the preview states what was found, what the format cannot carry, which
items the vault already has, and where each item will land.

## Backing up to a local file

On unlock and after changes, OpenSesame automatically updates an encrypted
copy in the browser’s private file system (OPFS). This works without a file
picker, including on the shared Pages site. It requires durable device storage
and Web Locks. The browser can deny protection against storage eviction.
Clearing site data, resetting the browser or deleting the vault removes the
local copy. If storage is session-only, download a copy before leaving.

For a separate file outside the browser, choose **Sync to file** where
available. Pick a dedicated file and grant write access.
If you cancel, deny access, or cannot use file sync, you can download a snapshot,
open provider settings, or choose **Skip external backup**. You can revisit
the choice in **Settings › Integrations › Backups** or from the reminder after
saving an item without a backup.

OpenSesame writes an encrypted snapshot now and updates it when the vault
changes. On dedicated, isolated and loopback deployments, the browser saves
the file handle in IndexedDB for this vault.
After a reload or restart, unlock the vault to resume sync automatically if
the browser still grants write access. On the shared GitHub Pages demo or
without durable browser storage, the selection lasts for this tab only. **Stop sync** forgets the handle and leaves
the last copy on disk. The browser-private copy continues to update.

If the browser asks for permission again, select **Resume sync** to authorize
the saved file. Automatic checks never prompt. If another app changes the file,
sync pauses. Choose a new file to preserve the old copy. Clearing site data removes the browser’s link
to the file. Use **Import** with the original unlock to restore the vault,
then set up sync again. Keep that unlock available separately.

**Download encrypted copy** saves a single snapshot, including in browsers
without file sync. Make a new copy after changes you want to keep.

## Exporting

The **Export** key beside Import opens the encrypted-backup sheet: one
`opensesame-offline-backup-<date>.json` (a project vault's name also carries the
first eight characters of its tomb id) holding the vault's sealed body and its
key-wrapping header — ciphertext only, never a plaintext dump. The unlock enrolled
on the vault opens it: the master password, the passkey or the PIN.
`opensesame-id vault verify <file>` lists a password backup's items by name and
path, and Import restores it on another device. A vault with no unlock enrolled,
and a guest vault, are not exported.

## Running it

```bash
npm run dev:web -w @opensesame/pages    # Pages on :5180, no backend (also `npm run dev:pwa`)
npm run dev -w @opensesame/pages        # Pages :5180 + Host :18787 + Identity :18788 + mock IdPs
npm run test -w @opensesame/pages       # vitest, then the relay's node --test suites
npm run relay -w @opensesame/pages      # the relay alone on :8789
npm run typecheck -w @opensesame/pages
npm run build -w @opensesame/pages
```

The local `dev` command starts the Host, the Identity API and the mock upstream
IdPs with the PWA (`scripts/dev/pages-dev.sh`). Static hosting cannot run the
Identity plane, so a static deployment names any Identity service in the setup
sign-in step or the Identity section's **Sign-in service** field, and the
connections service and local agent under **Settings › Integrations › Endpoints**;
with none configured, a section works on what the device holds and draws nothing
for a service that is not there ([ADR 0090](../../docs/adr/0090-static-frontend-complete-without-backend.md)).

## Git sealed store

Backups to git remotes (`backup.git-remote`, always on) run in the browser:
**Settings › Integrations** draws the git providers under Backups, and a GitHub
App is registered from this browser through the relay's `/api/github-app/*`
routes ([relay README](server/README.md)). The repository picker (on the GitHub
connector page, present when the optional Connections section is on) lists or
creates repositories through that App and defaults to a private
`opensesame-passwords` repository.

The sealed store itself is the Host CLI's `opensesame pass`.
`opensesame pass seal manifest.json --shred` encrypts a path manifest (a JSON array
of `{ path, secret, trailer }`, checked against
`spec/conformance/store-manifest.json`) into the store and deletes the plaintext, then
`opensesame pass backup` pushes ciphertext to the store's git remote. Importing a
manifest through the vault's Import key merges by store path (re-imports are
idempotent). The app has no key that writes a manifest. Agents never see the
manifest — they use ConnectionRefs only (ADR 0005 / 0037 / 0038).
