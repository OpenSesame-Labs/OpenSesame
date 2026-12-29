# Public navigation benchmark

From apps/browser-extension, run `npm run build`, then
`node tests/navigation-benchmark.mjs /tmp/navigation-results.json`.
Set PLAYWRIGHT_CHROMIUM to a Chrome for Testing executable and AUTH_PYTHON
to the service benchmark environment with Django, django-allauth,
Flask-Security-Too and Flask-SQLAlchemy.

The test installs the built MV3 directory unchanged. A test-only WSGI
wrapper generates public routes with random slugs, shuffled links and
two to five hops in front of three stock sign-in views. The extension
requests the pages. Playwright only enters addresses and presses extension
controls, including the simulated human choice. Each route changes after
the first replay. The changed menu has a new model-readable link followed
by an unfamiliar label. A discarded correction must ask again. A confirmed
correction must survive a browser restart with the same profile. A challenge
must stop before the goal. The original variant must remain usable.

Timings include automated UI clicks, exclude browser launch and do not
estimate human response time. No account is provisioned or submitted.

By default only the start URL is entered. Set PIN_GOAL=1 to repeat with
the destination specified. Both modes require a recognizable sign-in form
at the destination. The runner never submits it.

The retirement case keeps the same links but returns an empty HTTP 410
for the previously chosen page. The extension can reconsider the remaining
links once. It asks the person when the model abstains. A response with
content, a denial or a challenge stops the check instead. Reopen Chrome
with the same profile to exercise both confirmed corrections.

For desktop Firefox, run `npm run build:firefox`. Set FIREFOX and
GECKODRIVER to the browser and driver executables. With Selenium and
the same fixture dependencies, run
`python tests/navigation-firefox.py /tmp/navigation-firefox.json`.
A temporary launcher opens the real options page and a test-only driver
operates its controls. The driver reloads options between cases. It uses
the manifest's existing loopback access and adds no permissions. This
checks reload persistence. The Chrome and Brave runs restart the browser.

### Signed-in JavaScript guide

Run `node tests/live-guide.mjs` after the Chrome build with
PLAYWRIGHT_CHROMIUM set. The test stages the optional scripting grant
in a disposable extension copy. Playwright acts as the person entering the
fixture account and using the highlighted controls. The server requires an
HttpOnly session for each page. Delayed rendering, client-side state changes,
a document navigation, remembered choices and a verification stop are checked.
No login or password is entered by the guide.
