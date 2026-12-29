# Recovery in the installed extension

## Operating limits

In options, save an origin, the account and a login profile. For standard
forms, approve three permanent URLs for password change, login and account
confirmation. The organization must sign a recipe created with
`ChangePasswordRecipe::standard_form`, have the signer pinned and pass
the usual verification and canary checks. The Host rejects mixed targets.
The worker requires an exact local profile match and browser permission.
A release to a running Host is a separate operation.

Before creating a replacement, the extension opens a clean private login page
and predicts whether it could fill both fields and submit. That preview
uses a copy of the public form description and never submits. Explicit
selector profiles only get a profile and origin check at this point.

The local vault requires a sealed backup before submission and records
uncertainty before clicking. The previous credential remains in the vault.
A second private session verifies the new credential. If the site requests
verification, the person completes it in the private window. The window
waits up to 45 seconds for the account page subject to the run lease.
Two successive observations must identify the account and a visible sign-out
action at the pinned URL. The runner stops on a changed grant or run.
A verified candidate stays marked until the Host requests promotion.

If a run is interrupted, reopen options and check **Held candidates**.
Use **Recover** with the recovery key to open the backup. Confirm access
independently and save the working password. After disarming the site and
ending the run, **I restored access** retires the candidate. This manual
acknowledgement never promotes it or records a verified login. A third-party
site and a local vault cannot commit atomically. Browser storage loss, a
lost key, an unavailable provider or an interrupted challenge can still
require manual reconciliation.

Provider discovery is user initiated and limited to public HTTPS metadata.
The extension omits cookies, refuses discovery redirects and accepts only
same-origin endpoint links. Sites must permit public reads. OpenID Connect
discovery and links to native passkey management leave sign-in, enrollment
and key use with the provider. No OAuth client tokens or authenticator
secrets enter the model. The local control policy uses rendered geometry
checks and structured labels. It has no screenshot model.

## Reproduction

From the repository root, with dependencies installed, Chrome for Testing
available in PLAYWRIGHT_CHROMIUM and a Rust toolchain installed, run

```sh
cargo build -p opensesame-rotation-web --example loopback_recovery
cd apps/browser-extension
npm run build
RECOVERY_BENCH=architectures npx playwright test reset-benchmark.spec.ts --reporter=line > fixture.log 2>&1
ROTATION_HOST=rust RECOVERY_BENCH=architectures npx playwright test reset-benchmark.spec.ts --reporter=line > rust.log 2>&1
ROTATION_HOST=rust RECOVERY_BENCH=held-out npx playwright test reset-benchmark.spec.ts --reporter=line > held.log 2>&1
node tests/architecture-report.mjs fixture.log rust.log held.log > results.json
```

The replay suite comprises six configurations in four languages. It covers
single-field changes, one-time cookie exchanges, fetch submissions, simulated
device approval, delayed account hydration and combined transitions. The
held-out suite adds eight variants with a fresh server nonce and private
cookie for each login visit, plus four unsupported login controls. Each
successful held-out case requires two isolated visits and one login POST.
Passkey-only, federated-only, username-first and OTP-only forms must stop
before candidate generation. The model receives no site-specific selectors.

These are synthetic sites sharing a recovery server. Chrome loads a fresh
profile with the optional scripting permission pre-granted for headless use.
Playwright simulates the person requesting a reset, opening the test inbox,
redeeming a one-use link and arming the extension. The extension then drives
the reset and private login. The Rust mode uses the production rotation
executor and extension transport through an example process. Its loopback
HTTP adapter, approval, custody channel and backup store are fixtures.
It omits the deployed gateway, signed recipe ingestion and real email
delivery. Timings include the simulated user steps and exclude browser
startup and profile setup. The two replays exercise the same sites.

## Measured sample

The packaged MV3 worker has SHA-256
`20daa5c395a1ce8c6fe63f9ef5e57c1a03a2f89f2a45c5284a76781ab32dd6bf`.
Chrome for Testing 148 loaded this worker. The benchmark used the available
WXT 0.20.19 build environment. A separate install of the current lockfile
was used to check types and unit tests. Several jobs shared the same machine.

| Suite | Verified | Median | p95 | Over 10 s |
| --- | ---: | ---: | ---: | ---: |
| HTTP fixture replay | 24/24 | 3.585 s | 9.027 s | 1 |
| Rust executor replay | 24/24 | 3.434 s | 8.088 s | 1 |
| New login-session variants with Rust | 8/8 | 4.326 s | 7.284 s | 0 |

Every changed password had one successful private login, one protected
account view and a completed promotion. All four unsupported controls stopped
before generating a candidate. The p95 uses nearest rank and is the maximum
for the eight-case sample. These observations cannot establish a zero
failure rate for real services.

An initial server implementation sent four exchange cases directly to the
account. The event audit caught the missing exchange. Both full replay
suites above used the corrected server. In the first unsupported-control run,
the passkey site name caused an earlier stop on the change form. All four
controls were repeated with a neutral heading to exercise login preflight.
The eight supported cases are from their first visit. The test sites were
authored in the same project and share templates and server code.

## Local authentication services

From apps/browser-extension, after installing workspace dependencies, run

```sh
npm run test:services -- /tmp/service-results.json
```

Use Chrome for Testing via PLAYWRIGHT_CHROMIUM, Mailpit 1.35.1 on PATH or
via MAILPIT and the repository Rust toolchain. Set AUTH_PYTHON to the absolute
path of an isolated Python interpreter provisioned from verified packages.
Include the common and fsqla extras for Flask-Security-Too and the sqlalchemy
extra for FastAPI Users. Extras apply at installation time. The harness
checks package versions without installing anything. It builds the Rust
example and extension and runs 34 cases, then repeats cases 210–213 with a
one-second write delay. The process fails on
missing verdicts, a failed Playwright check, repeated writes or logins,
out-of-order verification, token reuse or incomplete promotion.
It removes temporary mailboxes, profiles, databases and diagnostic logs.
The JSON retains timings and case outcomes. PREBUILT_ROTATION=1 reuses an
already built debug example. See tests/service-benchmark.mjs for versions.

The harness saves the profile separately and skips the combined
save-and-allow action. It uses a test copy with scripting pre-granted and
private browsing allowed. It configures the profile, vault app address
and request page. It clicks **Request reset email**, grants site access and
confirms the account in extension options after the fixture redeems the link.
No Playwright or Selenium commands run on the mail provider, login or reset
pages in the services suite. The older synthetic suites above still simulate
a person opening their test inbox.

The extension submits one same-page request form, opens the vault app
settings route in another tab and waits for confirmation in options. In these
runs the test vault app confirms the single new message on behalf of a test
user and opens it. Its adapter reads Mailpit's message API or plain-text
view. No production extension code accesses an inbox directly. The adapter
does not test a live provider or the real approval UI. The fixture records when the adapter
reads the message and checks that this happens between the request and
redemption. It also checks that the link cannot be reused. Times include
mail and the simulated confirmation but exclude browser installation, setup
and the post-run audit. They cannot predict how long a person will take.

For Brave set PLAYWRIGHT_CHROMIUM to its desktop executable. For Firefox use
Firefox and geckodriver with Selenium 4.55 installed in the Python environment.
Firefox restricts WebDriver access to extension pages. The temporary copy adds
a setup script to operate the same controls, leaving the worker and runner
unchanged. Starting a test profile grants private access for that profile.
Set FIREFOX, GECKODRIVER and AUTH_PYTHON, then run

```sh
npm run build:firefox
npx tsx tests/firefox-services.ts 200 207 216 229 230 232
```

For a focused replay with a prepared environment and build, run

```sh
RECOVERY_BENCH=services npx playwright test reset-benchmark.spec.ts --workers=1 --reporter=line
```

Each case has an isolated SQLite database, disposable identity and local
SMTP inbox. The host HTTP and backup adapters are doubles. Django uses
its built-in views with application templates, while allauth supplies its
own templates. Cases 200–211 cover database, signed cookie and cached
database sessions with the two mail paths.

### Reset response regression

Before waiting for the native form response, all 12 hashes changed but
cases 204, 208 and 210 failed verification. Login requests arrived 26,
30 and 34 ms before the service reported the changed hash. The corrected
worker waited for the next document on native POSTs and for the form to
clear on asynchronous submissions. It verified and promoted 12/12 with
one submission and one login per case. The median and nearest-rank p95
were 2308 and 3609 ms including mail, or 1609 and 2310 ms after arming.
These are replays across two related frameworks, not 12 independent sites.

To reproduce the slower write test, add `AUTH_COMMIT_DELAY_MS=1000` to
the service command and append `--grep 'case (204|205)$'`. Both passed
with the one-second delay before processing the password change. The
fixture leaves login requests undelayed and checks their arrival order.
The reported hash observation follows the view returning and is not an
exact timestamp of the database commit.

### Additional services and mail formats

Cases 212–219 use Flask-Security-Too, Flask-Login, SQLAlchemy and SQLite.
Flask-Security sends multipart mail and validates the token. An application
adapter exchanges the original URL for a signed session and renders Flask-WTF
forms at permanent URLs. The two mounts use root or prefixed identity routes.
Half the cases enable automatic sign-in on reset. A separate Flask-Login
event must still prove the private login. Cases 220–227 add file and
cache sessions. Cases 228–229 use FastAPI Users with SQLAlchemy, a signed
email token and JWT login. Cases 230–231 use Django REST Password Reset
for token creation, validation and consumption with Django login. Cases
232–233 use Better Auth with Node 24 SQLite, SMTP and its session API.
These are six auth implementations, three of which share Django. The
application adapters provide forms and permanent landing URLs. This is
a framework integration test, not evidence of arbitrary site support.

## Connected mail in the app

In the unlocked app go to Settings → Features → Password reset. Add a reset
email, expand **Show mail server** and choose Fastmail or configure your
own JMAP service over TLS. For Fastmail create a mail access token at the
provider, leave the username blank and put the token in the concealed password
field. Save the settings. Other servers must support browser
requests from the app origin and expose a same-origin JMAP API. Select the
mailbox in the login's **Reset email** field.

Save the vault app base in extension options. With a standard login profile
selected, enter the site's permanent request URL in **Forgot your password?**.
Keep the options tab open. For tracked resets, the vault can check for a
possible message after you approve the check. Verify the sender and account
in your inbox and open the new link in the same browser. Return to options
within two minutes and confirm only if the site shows the expected account.
The app never sends mailbox credentials or emailed URLs to the extension.
The profile must specify the site's password-change URL.

The Firefox package is unsigned for temporary desktop loading. Mobile
Chrome and Brave do not provide a supported install path for this build.
Firefox on iOS lacks these extensions and Firefox Android lacks the private
window creation API required for verification. Use desktop for the runner.
