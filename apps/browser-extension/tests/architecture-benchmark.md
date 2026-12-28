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
With Chrome and the Rust example built as above, install Mailpit 1.35.1 on PATH or set MAILPIT to its binary. From apps/browser-extension run

```sh
python3 -m venv /tmp/auth-services
/tmp/auth-services/bin/pip install Django==5.2.20 django-allauth==65.23.4
AUTH_PYTHON=/tmp/auth-services/bin/python RECOVERY_BENCH=services npx playwright test reset-benchmark.spec.ts --workers=1 --reporter=line
```

Each run creates a temporary SQLite database and loopback SMTP inbox. Django uses its built-in auth views with application templates and a username autocomplete hint. Allauth uses its own views and templates. Cases 200–205 open the message via Mailpit's API. Cases 206–211 read its rendered text in Chrome. Both check delivery and recipient via the API. The simulated user requests and opens the link. The installed extension performs the change and fresh login under the Rust executor. The test checks the stored hash changed, a login signal fired for the seeded account, its protected view loaded and the original link became invalid. Run times exclude provisioning and the final link reuse check. The Host HTTP and backup adapters remain local doubles.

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

Install the following in the same fixture environment for the expanded suite.

```sh
/tmp/auth-services/bin/pip install 'Flask-Security-Too[common,fsqla]==5.9.4' Flask==3.1.3 Flask-Mail==0.10.0 Flask-SQLAlchemy==3.1.1
```

Cases 212–219 use Flask-Security-Too, Flask-Login, SQLAlchemy and SQLite.
Flask-Security sends multipart mail and validates the token. An application
adapter exchanges the original URL for a signed session and renders Flask-WTF
forms at permanent URLs. The two mounts use root or prefixed identity routes.
Half the cases enable automatic sign-in on reset. A separate Flask-Login
event must still prove the private login. Both the API and Mailpit's rendered
HTML inbox are exercised. Cases 220–227 add Django and allauth file and cache
sessions with both mail paths. This gives 28 configurations of three auth
implementations. The extension uses no fixture selectors. The harness supplies
the approved account and permanent URLs and opens the email as the test user.
