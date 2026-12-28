# Browser-local account recovery

Run this benchmark in the browser-extension workspace using the project's Chrome for Testing installation. Use an absolute path to a saved copy of the previous chrome-mv3 build for BEFORE. Run each build once against the same case IDs. Keep failed cases in the log.

```sh
export PLAYWRIGHT_CHROMIUM=/path/to/chrome-for-testing
export RECOVERY_BENCH=1
npm run build
RECOVERY_BUILD="$BEFORE" node_modules/.bin/playwright test reset-benchmark.spec.ts --fully-parallel --workers=2 --reporter=line > before.log 2>&1
node_modules/.bin/playwright test reset-benchmark.spec.ts --fully-parallel --workers=2 --reporter=line > after.log 2>&1
node tests/recovery-report.mjs before.log after.log > results.json
```

The normal test asserts completion and will exit nonzero on missed tasks. The report refuses missing or duplicate case IDs. A passing task requires one request, one redemption, one accepted password change, successful login in a private context with no recovery cookie, and final vault promotion. Failures after a change are counted as failures even if the server accepted the replacement password.

## What drives the browser

Playwright starts a new profile and loads the built extension. In this disposable installation only, scripting permission is staged in the manifest to stand in for Chrome's native prompt. The test enables private browsing and provisions the extension through its UI. Each trial uses a separate loopback site, fake Host, synthetic mailbox and random credentials. The fixture issues a single-use link and binds redemption to the original browser with an HttpOnly cookie. The simulated user requests and opens the link and arms the extension. The interval starts immediately before opening the recovery form, after profile setup. Timings for individual events are relative to arming, so request and redemption times are negative.

The extension consumes the test Host's approved steps. A Host claim supplies the destination, permitted operation and selector. The worker runs the embedded quantized control model locally and compares the prediction with the claim. The test Host supplies no predictions. The model sees control metadata and fill-state flags. The original labels are checked in the page just before acting. The extension generates and seals a candidate, fills the form, submits it once, verifies by private login, then promotes the verified candidate. All site and Host traffic in the fixture uses loopback. Chrome is launched with background networking disabled and non-loopback DNS resolution blocked.

The new observation layer reads each approved control twice. Missing or disabled controls get one bounded wait for a DOM mutation and one more pair of reads. A changed nonempty result, changed approval, or model abstention stops the action. No model-driven fill or press is replayed after an uncertain transport failure. The only adaptation of label vocabulary is typographic normalization. Gallery-specific matching and OCR are excluded.

## Scope

Six synthetic site designs share the same server and authorization protocol. Eight layout and timing combinations per design vary labels, accessible naming, confirmation requirements, disabled states, and help or cancel controls. These 48 cases were authored separately from the model training generator. They share selectors and a known sequence. Some early cases exposed timing problems during development. The completed suite measures guided recovery on these fixtures. It cannot establish first-visit autonomous recovery on unknown public sites. A real mailbox, external service, MFA, CAPTCHA and production Host are outside the test.

Latency percentiles use nearest rank among successful runs. The two suites overlap in time and compete for CPU. They complete different subsets of tasks. Total times include simulated user actions, site response, validation and vault operations. Treat them as workflow timings, not raw inference latency.

## Additional validation and first-visit cases

The 16 delayed-validation trials use two additional designs that replace an initially empty panel, then enable the submit button after asynchronous input validation. The first observation build waited for the login button to become enabled before allowing either field to be filled. It changed the synthetic password but failed verification in all 16 cases. This cohort informed the release fix. It is development data.

The release can read a disabled button's label during login planning. Before any click, it waits for the site to enable the button, reads the approved control again and checks the original label. It never changes the disabled attribute. A failed wait leaves the result indeterminate.

The last 16 cases were written after the release worker hash was frozen. They use four more sets of copy, randomly generated field IDs with external labels, and four layouts including reordered controls, delayed inputs and aria-disabled validation. These cases were not used for tuning. They share the recovery protocol and selectors. The independent reachability test completes these same cases with scripted actions and records the model's first decision separately in Chrome. Its completions are excluded from the model results.

```sh
RECOVERY_BUILD="$OBSERVER" RECOVERY_BENCH=holdout node_modules/.bin/playwright test reset-benchmark.spec.ts --fully-parallel --workers=2 --reporter=line > delayed-before.log 2>&1
RECOVERY_BENCH=holdout node_modules/.bin/playwright test reset-benchmark.spec.ts --fully-parallel --workers=2 --reporter=line > delayed-after.log 2>&1
RECOVERY_BENCH=fresh node_modules/.bin/playwright test reset-benchmark.spec.ts --fully-parallel --workers=2 --reporter=line > fresh.log 2>&1
node_modules/.bin/playwright test recovery-check.spec.ts --workers=1 --reporter=line
node tests/recovery-report.mjs before.log after.log delayed-before.log delayed-after.log fresh.log > results.json
```

The archived builds are identified by the SHA-256 digest of background.js. BEFORE refers to the previous build. OBSERVER refers to the intermediate build with missing-field waits.

| Build | SHA-256 |
| --- | --- |
| Previous | 19b6e3e712a56596b9d1ac19b62349ee5be1ea812f0da69d619e52f94b4b4e95 |
| Intermediate | 2f4411826d87de895c58a9dba3e63fc6af56e4b81899b9c28a752d4dc2f6faf6 |
| Release | e44bf00b3a2420e9707f723fd89e7110bc6cc0676e73a7930708e86bbd4e5535 |

The independent simulated user completed all 16 fresh trials. On the first reset screen a separate browser-side probe of the local policy abstained ten times and predicted a current-password action twice where only a new-password action was approved. The other four first decisions matched. Two of those trials subsequently stopped during confirmation. No refused trial sent a password-change submission. The model-removal control, run on a disposable copy with the learned parameters zeroed, also stopped before sending any credentials.

Do not treat results from the first two cohorts as a first-visit success rate. The fixture workflow supplies approved destinations and selectors. The final cohort tests new designs within that workflow. None of the runs demonstrate autonomous mailbox access or navigation across arbitrary sites.

## Release measurements

| Cohort | Completed | Successful median | Successful p95 | Over 10 s |
|---|---:|---:|---:|---:|
| Previous build | 14/48 | 2483 ms | 4810 ms | 0 |
| Release on same 48 | 48/48 | 2094 ms | 3435 ms | 0 |
| Delayed validation before fix | 0/16 | — | — | 0 |
| Delayed validation after fix | 16/16 | 3898 ms | 5122 ms | 0 |
| First visit after freeze | 2/16 | 3061 ms | 4223 ms | 0 |
