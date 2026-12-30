# @opensesame/browser-extension

A WXT (Manifest V3) browser extension on the Client plane. Its background
service worker reports Host API health, whether the local daemon answers, and
a client-core sync cursor; the popup shows that status and lets the user set
the Host API base. It is also the **local runner** of a person's own sandboxed
runs: it claims the steps of a run the person owns, executes each verb in the
page it is armed for, performs the candidate custody steps in its own sealed
store, and settles what it did. It never exposes a secret or a `getSecret()`
affordance to a web page, and no credential ever travels to the Host.

## Where it fits

- **Used by:** nothing in the workspace depends on it; it is loaded into a
  browser. Setup for people and agents is in
  [skills/opensesame-chrome-extension](../../skills/opensesame-chrome-extension/SKILL.md).
- **Builds on:** [`@opensesame/api-client`](../../packages/api-client)
  (`createApiClient`, `normalizeLoopbackBaseUrl`),
  [`@opensesame/client-core`](../../packages/client-core) (`createCursor`,
  `persistSealedStore`),
  [`@opensesame/browser-at-rest`](../../packages/browser-at-rest) (`sealForRest`,
  `openFromRest`), [`@opensesame/os-domain`](../../packages/os-domain).
- The Host API base is loopback only. The popup refuses a non-loopback URL
  before it is stored, and the background ignores a stored value that no
  longer normalizes to loopback and falls back to `http://127.0.0.1:8787`.
  `host_permissions` is limited to `http://127.0.0.1/*` and
  `http://localhost/*`.

## The local runner

The runner is the extension side of the step protocol
(`POST /api/v1/agent/runs/{id}/steps/claim` and `…/steps/{seq}/outcome`;
[ADR 0076](../../docs/adr/0076-autonomous-web-login-rotation.md) §8,
[ADR 0079](../../docs/adr/0079-shared-sessions-and-scoped-grants.md) §4,
[ADR 0082](../../docs/adr/0082-agent-run-registration-ceremonies.md) §4). It
lives in `runner/`, wired into `entrypoints/background.ts`, and is set up on the
options page (`entrypoints/options/`).

| Piece | What it does |
|---|---|
| `runner/loop.ts`, `drive.ts`, `readiness.ts` | One pass over the person's runs every minute (an alarm), plus one when an origin is armed. A run is claimed only when the Host lists it as the person's, it is `agent_driving` with the agent as driver, its origin is **armed** and the browser still **grants** it, a credential for the origin is held, a recovery key is pinned and a private window is allowed. The run is re-read before every claim; the moment a person asks for the page, is parked for or takes it, nothing more is claimed and the page is left as it is |
| `runner/driver.ts`, `verify.ts` | One step, executed. `navigate` (inside the run's origin only), `wait_for`, `fill_credential`, `assert_present`, `submit`, `read_dom_redacted`, `verify_login` (a fresh login in a private window), and the custody steps `generate_candidate`, `seal_candidate`, `promote_candidate`. `screenshot_redacted` answers `failed/refused`: this browser adapter cannot prove which masked document its screenshot contains. A step it does not know is refused and not settled; the two ceremony captures answer `failed` because no envelope scheme exists to seal to |
| `runner/page-fns.ts`, `tab.ts`, `browser.ts` | The functions injected into the run's tab (isolated world, top frame, on demand — no content script), and the tab, grants and private window around them |
| `runner/wire.ts` | Outcomes in exactly the shape the Host decodes (it refuses unknown fields). No constructor takes a value; every answer passes `guard` against the step it answers; page text is scrubbed of every value the runner holds |
| `runner/vault.ts`, `backup.ts`, `store.ts` | The runner's own credentials and candidates, **sealed at rest** (`sealForRest`, [ADR 0149](../../docs/adr/0149-nothing-stored-in-the-clear.md)) and bound to their names. A candidate is backed up as a hybrid envelope (RSA-OAEP-256 + AES-256-GCM) addressed to a **recovery key** whose private half the person keeps off this device, put in the Host's ciphertext store and read back byte for byte; only then is `seal_candidate` answered `backed_up: true`. With no recovery key, or a Host that refuses or returns something else, it is `backed_up: false` and the run stops before the submit |
| `runner/settings.ts` | The Host session token, the armed origins (30 minutes each) and the runs in flight, all sealed. The last answer is kept so a settle that never arrived is answered again rather than a `submit` being pressed twice |

What a person does, once, on the options page: save a Host session token, pin
(or create) the recovery key, save a credential and — optionally — a login
check for an origin, then press **Allow this site** while a run is waiting. The
browser asks for that one origin and `scripting` on that click; the grant is
given back when the run ends or the arm expires. Messages that arm, disarm or
ask for status are answered only to this extension's own pages.

Screenshots remain unavailable even when a run has a site grant. Chromium's
`captureVisibleTab` targets whichever tab is active and does not bind the
pixels to the document where masks were installed; the active tab or document
can change during capture. The runner therefore returns `failed/refused`
instead of a frame. A future tab-targeted capture mechanism would also need to
prove that the captured document and mask generation match. Chrome's debugger
API could target a tab, but would add a powerful permission and still require
that document and mask proof; adopting it requires a separate permission and
design review. Other runner steps remain available.

The runner authenticates with a bearer session token and holds its own
credentials. A DPoP-bound token is one the Host refuses without its proof key
(401), so the runner claims nothing under it; it does not read the Pages vault
or the sealed store.

## Not here: autofill

Filling a focused login field by reference after a person's gesture is the
optional `browser-autofill` plugin, a separate companion extension a person
installs at runtime:
[`apps/browser-extension-autofill`](../browser-extension-autofill)
([ADR 0150](../../docs/adr/0150-surrogate-credentials-at-the-last-hop.md)
§6.4, §7). Nothing of it is here: no fill guard, no daemon fill route, no
standing page permission. `tests/capability-parity.test.mjs` leaves that
plugin's registry rows to the companion's own parity test.

## Surface

| Piece | What it does |
|---|---|
| `entrypoints/background.ts` | Creates the sync cursor (`extension-device`), persists an empty sealed store on install, answers runtime messages, and wakes the runner on an alarm |
| `opensesame.health` message | Returns `{ health, daemon, discovery, cursor, hostBase }` from `client.health()`, `client.probeDaemon()` and `client.discover()` |
| `opensesame.sync_cursor` message | Returns `{ cursor }` |
| `opensesame.runner.status` / `.arm` / `.disarm` messages | What the runner has ready; arm one origin (once the browser has granted it) or give it back. From this extension's own pages only |
| `entrypoints/options/` | The runner's setup: session, recovery key, credentials, the site to drive, held candidates and their recovery |
| `entrypoints/popup/` | Status list (Host API, daemon, sync cursor) and the Host API base field, stored sealed at rest (ADR 0149) as `hostApiBase` in `chrome.storage.local` |
| `wxt.config.ts` | Manifest: `storage` and `alarms` permissions and loopback hosts (standing); `scripting` and `https://*/*` as **optional** only; no content script; extension-page CSP `script-src 'self'`; build target `chrome111`/`firefox115` |

## Develop

```bash
npm run dev -w @opensesame/browser-extension            # wxt dev
npm run build -w @opensesame/browser-extension          # wxt build
npm run typecheck -w @opensesame/browser-extension      # wxt prepare + tsc
npm run test -w @opensesame/browser-extension           # vitest (runner/) + node --test tests/*.mjs
npm run test:install -w @opensesame/browser-extension   # playwright install chromium
PLAYWRIGHT_BASE_URL=http://127.0.0.1:8787 \
  npm run test:e2e -w @opensesame/browser-extension     # live-gateway suite
```

`tests/pact.test.mjs` checks the source order of the loopback fence (normalize
before store, normalize before use) and that no `getSecret(` appears.
`tests/runner-pact.test.mjs` pins the runner's structure: nothing stored in the
clear, no logging, no outcome constructor that takes a value, every answer
guarded, a step decoded before it is run and re-read before it is claimed, every
injection origin-checked, messages from own pages only, and a manifest that
holds nothing standing for the runner. The behavioural pacts are the vitest
suites beside the code: a fake Host as strict as the real one, a full
change-password recipe walk over jsdom pages, and the negative cases (a run
that is not the person's, an unarmed or ungranted origin, a person holding the
page, an unknown step, an off-origin navigation, an unprovable backup, a
rejected or indeterminate login, a settle that never arrived). The
Playwright suites run under `test:e2e` (which runs `wxt build` first):
`tests/runner-storage.spec.ts` loads the built extension into Chromium and
checks that credentials are sealed and cross-origin ciphertext replay is
refused; `tests/auth-surface.spec.ts` is skipped unless `PLAYWRIGHT_BASE_URL`
points at a running gateway, and reads `OPENSESAME_OPERATOR_TOKEN` for the
operator header.

## Related

- [ADR 0005](../../docs/adr/0005-authority-handle-connectionref.md) — ConnectionRef, no `getSecret()`
- [ADR 0017](../../docs/adr/0017-host-client-product-topology.md) — host/client topology
- [ADR 0082](../../docs/adr/0082-agent-run-registration-ceremonies.md) — the extension as a second ceremony runner
- [Audit: extension Host API loopback fence](../../docs/security/audits/2026-08-08-extension-host-fence.md)

## Default reset model

The MV3 worker imports the
[policy](../../packages/cua-password-reset/src/control-decision.ts) and
[quantized parameters](../../packages/cua-password-reset/src/reset-policy.json).
It needs no inference server, model download or API key. The extension
still needs a Host connection and site permission.

`reset-cua/deepsets-int8-v1` is a task-specific neural policy with 2,400
signed 8-bit weights. A shared encoder embeds each control's label tokens,
kind, fill state and task. Each element sees the summed page embedding.
The network scores all element and action pairs against a stop option.
It runs again after each action. Labels are English. Password values,
selectors and the intended next action are excluded from the model inputs.

The [trainer](../../packages/cua-password-reset/training/train.py) generates
23,000 synthetic training states and holds out 1,000 states from the same
generator. Rebuild the weights with NumPy 2.3.5 from the repository root.

```sh
OPENBLAS_NUM_THREADS=1 python packages/cua-password-reset/training/train.py
sha256sum packages/cua-password-reset/src/reset-policy.json
```

The measured artifact has SHA-256
`a6290089389c994a203ab89791f10f3f3c67c64c680937628c5beff25c8e8fad`.

### Browser-local recovery checks

See [standard form recovery](tests/standard-recovery.md) for the opt-in
profile, Host requirements and frozen Chrome benchmark without site-specific
form selectors.

The [generalization benchmark](tests/semantic-benchmark.md) compares the
previous build with deterministic interpretation of corroborated HTML form
hints. The model still selects each action, and every action must match the
approved operation and control. The extension checks the original label
and password purpose at the time of the write.

The [recovery benchmark](tests/recovery-benchmark.md) exercises the installed
worker on synthetic one-use reset links, including a separate private login
and candidate promotion. Its first-visit cohort is reported separately.
The [observation layer](runner/observation.ts) compares control metadata,
normalizes typography for local inference, and waits for missing or disabled
fields without replaying credential actions.

### Authority and limits

The policy selects the control and action for each form interaction.
The extension can execute only the current Host claim. A disagreement stops execution.
Verification uses a separate login context and a bounded observation loop.
The model has no authority to choose destinations, read mail, grant access,
solve a challenge, decide verification succeeded or promote a password.
Those operations remain under the existing workflow. Arbitrary site
discovery and visual navigation are outside this model's capabilities.

### Remembering a verified sign-in

For standard forms, the local extension remembers up to twelve confirmed
variants per exact origin. Each record contains three observation digests and
field positions, plus the category of any human verification step. Digests
include the approved URLs, policy version and model identity. The device seals
the records. Removing a credential removes its history.

A matching prefix can skip model calls. The live form, origin, permission and
account checks still run. An unfamiliar observation goes to the local model.
If verification fails, the extension discards matching history and holds the
candidate for review. It never retries a submission to learn another variant.
Use the held candidate recovery controls to reconcile access before trying
again. Human verification stays on the website. The extension records no
keystrokes or challenge responses and cannot edit signed Host recipes.

### Find the sign-in page

Open extension options and enter a start page under **Find the sign-in page**.
Optionally enter the exact sign-in address to restrict the destination.
Choose **Check route**. The extension checks up to six same-origin public
links with anonymous GET requests. It uses saved choices, then the bundled
model, then asks you. Check each address before **Confirm and save**.
**Correct route** lets you choose every link. **Forget routes** clears the
history for the entered start and optional destination pair.

This works with static HTML menus and standard password sign-in pages.
Interactive menus, redirects and security challenges require manual navigation.
The extension opens the destination only when you choose **Open sign-in page**.
Sign-in and verification stay with you. This feature stores sealed fingerprints
and choice positions and never operates the sign-in form.
See the [navigation benchmark](tests/public-navigation.md).

### Signed-in menus and JavaScript pages

Use **Guide me through site menus** in extension options with the permanent
start address of a site where you are already signed in. The guide opens
a regular tab and waits for a stable menu. Choose a step in options, use
the highlighted control on the site, then return to **Check next page**.
It supports a limited set of English account and security labels, with
up to eight choices per route. It never presses the highlighted control.

At an email request page, confirm the address for the selected saved origin.
Review it in **Forgot your password?** before pressing **Request reset email**.
A saved route stores sealed fingerprints and menu positions. Enter the
same start address and use **Forget guide steps** to remove them. Continue
manually for challenges, ambiguous menus, embedded frames or unsupported
pages. A private login check remains separate from your signed-in tab.
