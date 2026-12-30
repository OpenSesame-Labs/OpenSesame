# Standard form recovery in Chrome

Enable **Detect standard forms on this site** in extension options. Save the
origin, account name, existing password and three distinct exact URLs for
change, login and the authenticated account. All must share the granted
origin and have no query or fragment. Existing explicit profiles still work.

This mode requires a compatible Host. The loopback test Host uses
`@standard-form` in the selector slot for the form operations. This token
authorizes local discovery within an approved profile and is never evaluated
as CSS. The Rust Host now validates the signed recipe. No deployment is part of
this test. The Host still specifies the operation order. The embedded
`reset-cua/deepsets-int8-v1` policy makes control decisions locally from
structured form observations. It does not interpret screenshots.

The extension supports a single native password form that posts to the
same URL with explicit autocomplete purposes, visible labels and one
recognized submit action. It rechecks observations before writing or
clicking. The private login must reach the approved account URL with the
expected user and visible sign-out control before promotion. Sites with
additional authentication, ambiguous actions or different form structures
may require manual completion.

## Frozen evaluation

The built worker SHA-256 was
`40d7362f5d8ef5d18b5ca56d13fc40c437e77967c49e3ba4e3f49836bf612708`.
The 12 fictional site designs were authored after freezing the worker.
Each has a static and delayed variant on a shared synthetic server.
They vary label associations, helpers, unrelated forms, button placement,
field ordering and validation delays. Routes, control IDs and field names
are randomized. The extension receives approved URLs without site-specific
target selectors. All designs share a recovery protocol and English labels.

Each case loads the built MV3 extension in a fresh Chrome profile. The
test copy pre-grants scripting for headless Chrome. Playwright operates
extension options, requests a reset as the user, redeems the one-use link
in a test inbox and arms the worker. Timing starts before the request,
after setup. No external mail delivery or human delay is measured.
The server requires a recovery cookie and nonce, checks both copies of
the replacement password, rejects cookies on the private login and gates
the account page on a new authenticated cookie. A pass requires one request,
redemption, change, login attempt, successful login, account view and
completed promotion. No repeated submissions or login attempts are allowed.

22 of 24 passed. Successful runs took 2.134 s median and 3.704 s p95
(nearest rank). Cases 126 and 127 stopped at the “Finish setup” action
before any change. Both are retained as failures. Separately, saved-profile
regressions 84, 85 and 87 passed after fixing the Continue guard. Each
had previously changed the password without making a login attempt.

## Reproduction

Run in apps/browser-extension with dependencies and Playwright Chromium
installed. Set PLAYWRIGHT_CHROMIUM to use Chrome for Testing. The first
command after build reports a failing exit status for any incomplete case.
Preserve its log. The optional report command needs the historical
80–103 baseline log from the earlier build as its third argument.

```sh
npm run build
RECOVERY_BENCH=standard npx playwright test reset-benchmark.spec.ts --workers=2 --reporter=line > standard.log 2>&1
RECOVERY_BENCH=prospective npx playwright test reset-benchmark.spec.ts --grep 'case (84|85|87)$' --reporter=line > confirm.log 2>&1
node tests/standard-report.mjs standard.log confirm.log semantic-prospective.log > results.json
```

### Additional loopback reset providers

The disposable provider lab uses the upstream reset library for issuing,
checking and consuming each ticket. It shares a small WSGI front end, SMTP
delivery and login session. Each browser run gets a new process and a new
account. These runs compare password brokers under a common web interface,
not separately designed UIs. No external site is used.

Install the service benchmark dependencies and PHP 8.4 with SQLite, mbstring,
XML and curl extensions. In a temporary Composer project install
`delight-im/auth:^9 illuminate/auth:^12 illuminate/hashing:^12 symfonycasts/reset-password-bundle:^1.27`.
Set AUTH_VENDOR to the absolute vendor directory and AUTH_PHP to php.
From apps/browser-extension, build the same Chrome and Rust targets as
the service benchmark, set AUTH_PYTHON and MAILPIT to the test runtime
paths and run `RECOVERY_BENCH=providers ../../node_modules/.bin/playwright test reset-benchmark.spec.ts --workers=1 --reporter=line`.
Cases 234–239 use Delight Auth, the Laravel password broker and SymfonyCasts
ResetPasswordBundle, each once per test inbox reader.

Cases 240–243 add Djoser 2.3.5 with django-templated-mail 1.1.1 and
django-rest-registration 0.9.0. Use the same Django runtime and install
the packages into the test environment or set AUTH_TEST_PACKAGES to the
test-only package directory. Djoser uses its password reset email context,
serializer and reset-confirm view. REST Registration uses its signer and
password reset processor with one-time links enabled.

Cases 244–245 use Rodauth 2.53.0's internal request API, native account
creation, password reset key table and password checks. Use Ruby 3.3 with
rodauth, bcrypt, sequel, sqlite3 and mail installed and set AUTH_RUBY to
the Ruby executable. The test driver has no access to the provider's tables.

Odd-numbered provider lab cases now start inside a signed-in workspace.
The simulated person signs in using the disposable fixture credential,
selects three guide steps in options, uses the highlighted controls across
a client-rendered menu and a full page load, and approves the request-page
address. The harness never supplies that address in these cases. The extension
requests the email, then the test mail adapter simulates confirmation.
The guide time is measured separately as guideMs. Add it to ms for the
combined time excluding provisioning and the initial workspace login.

Cases 246–247 start PocketBase 0.28.4 on a random loopback port using
AUTH_POCKETBASE. PocketBase registers the account, sends SMTP, consumes
the ticket and authenticates the new login. A test-only local hook checks
ticket validity before and after redemption. The lab still owns the web UI.

### Reproduce all 52 Chrome checks

Prepare the service dependencies above, build the Rust loopback executor
and run `npm run build` in apps/browser-extension. Set PLAYWRIGHT_CHROMIUM
to Chrome for Testing, then run
`npm run test:all-providers -- /tmp/full-reset-results.json`.
The report requires one result for each case and counts delayed writes
separately. Three workers run with independent profiles and accounts.
The headless test copy stages Chrome's optional scripting permission.
A test user approves the message through a local mail adapter. A fresh
private-window sign-in, account evidence, successful promotion and a
rejected second use of the email link are required.

There are 13 provider integrations. Configuration variants and the four
delayed reruns are not additional providers. The seven new integrations share
a test web front end. Their native libraries or backend handle credential
recovery. The seven signed-in runs are included in the 14 new cases.

To summarize saved logs, pass their common prefix as a second argument.
The files must end in `-new.log`, `-references.log` and `-slow.log`.
Every verdict needs finite, nonnegative `ms` and `guideMs` measurements.
Saved logs do not identify the original build, so the report sets `build`
to null and labels the source as `saved logs`.
