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
