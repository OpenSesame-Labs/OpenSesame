# @opensesame/visual-contract

Pixel-level visual regression contract for `apps/pages` against the
`tests/visual-contract/baselines/*.png` test fixtures. These are the six approved comparison inputs, kept separate from
implementation evidence and temporary review captures.

## Why this exists

[`DESIGN.md`](../../DESIGN.md) is the design contract for `apps/pages`: one
light paper surface with a hairline-divided rail, zero-spread neutrals, teal
as the single accent for state and identity (primary actions are ink), the
mono terminal voice with sans prose, the slot-reel `open-sesame` wordmark,
and the front door as the first screen of an empty device (ADR 0115). Those
are qualities a type checker and a unit test suite cannot see. This package
renders the real app with Playwright and diffs it, pixel by pixel, against
six checked-in reference screenshots so a change that silently moves one of
those screens fails a test instead of shipping.

The six baselines it enforces:

| Baseline | What it captures |
| --- | --- |
| `pages-desktop.png` / `pages-mobile.png` | The create page of a fresh device: a WebAuthn passkey prompt, Create my vault, and the other ways to start as links (ADR 0232) |
| `vault-unlock-desktop.png` / `vault-unlock-mobile.png` | The passkey chooser behind "Choose a passkey device" |
| `vault-list-desktop.png` / `vault-list-mobile.png` | The empty vault, right after sealing |

## Running it locally

Pixel baselines are deliberately *not* part of `npm test` or of
`.github/workflows/ci.yml`. They do run in the weekly release checks, whose
`complete-verify` job runs `npm run verify` on a hosted runner, so a capture
must not depend on the host. `fonts.conf` fixes the fonts on Linux: the
suite's browser sees Liberation Sans and Liberation Mono and nothing else
(Debian and Ubuntu package `fonts-liberation`), whatever the machine prefers.
`npm test` in this package runs the unit
suite (`src/*.test.ts`) only. The package's `test:integration` script is the
same `playwright test` as `test:visual`, so the root `npm run test:integration`
(and therefore `npm run test:all` and `npm run verify`) does run the pixel contract.

```bash
# from the repo root, after `npm install`
npm run test:visual
# equivalent to:
npm run test:visual -w @opensesame/visual-contract
```

This drives `playwright test` (config: `playwright.config.ts`), which:

1. Builds Pages' workspace dependencies with `turbo run build
   --filter=@opensesame/pages^...`, then builds Pages at `VITE_BASE=/` into
   ignored `work/visual-contract-dist`. The existing stamped-build and worker
   output seams preserve the deployment profile and include the distributed
   worker variants. The canonical `apps/pages/dist` remains unchanged.
   Vite previews this isolated output on strict loopback port `5182`;
   `reuseExistingServer: false` prevents reuse of an unrelated developer
   server. Root-base navigation matches Playwright's leading-`/` URLs.
   `PAGES_VISUAL_PREBUILT=1` skips the build and previews an existing
   `work/visual-contract-dist` instead; the config throws unless that
   directory's `index.html` loads `/assets/` (a `VITE_BASE=/` build).
2. Runs `tests/vault-visual-contract.spec.ts` under two projects —
   `desktop` (1440×900, matching the checked-in baselines) and `mobile`
   (390×844, `devices["iPhone 13"]` with
   `isMobile`/`hasTouch`) — walking the first run a visitor walks today:
   the create page (`apps/pages/src/screens/FrontDoor.tsx`, `.door`), the
   "Choose a passkey device" button, "Create vault with passkey" button, recovery and backup offers and vault
   (`apps/pages/src/sections/VaultSection.tsx`, `.vault`). Desktop shows
   the empty `"Your vault is empty"` list; phone opens its Sections tree with Vault
   expanded and all selected, retaining the empty list behind it. Both verify
   the unlocked vault and its empty state before capture. Every test gets a fresh browser context, so every run
   is a true first run. The localhost preview uses a virtual CTAP2.1 authenticator with PRF. The spec rejects typed sealing and uses browser WebAuthn. Pages calls no backend by default
   (ADR 0090), so a request that leaves the preview origin, or an uncaught
   page error, fails the test. Service workers are blocked
   (`serviceWorkers: "block"`, as in the other Pages harnesses): a fresh
   context would otherwise install one and reload on its first
   `controllerchange`, at a moment of its own choosing.
3. Screenshots each screen with `page.screenshot()` (not Playwright's own
   `toHaveScreenshot` snapshot mechanism — we need exact, stable output
   filenames to diff against the pre-existing `tests/visual-contract/baselines/*.png`
   baselines ourselves) and pixel-compares it via `src/compare.ts`
   (`pixelmatch` + `pngjs`, `threshold: 0.1`). Pixelmatch 8 uses a different
   color metric, so the comparator also runs the approved v7 metric and uses
   the larger mismatch count and its diff image. This keeps the existing gate
   until an intentional review calibrates the new metric against real captures.
   A screen fails past a **1.5%** mismatch budget measured against all pixels,
   or past a **5%** budget
   measured against its content pixels (those that are not the baseline's
   dominant background colour in either image), whichever trips first.
4. Always writes `output/<name>-captured.png`; on failure also writes
   `output/<name>-diff.png` (the pixelmatch visual diff) and
   `output/<name>-actual.png` (the raw capture) for a human to look at.
   `output/` is git-ignored — see `.gitignore` — and is never committed.

Browser selection prefers an explicit `PLAYWRIGHT_CHROMIUM` executable,
then `/opt/pw-browsers/chromium`, then the newest installed Chromium in
`PLAYWRIGHT_BROWSERS_PATH` or the standard user cache. Both `chrome-linux`
and `chrome-linux64` cache layouts are supported. A missing explicit path
fails clearly. The selected executable is launched directly; no browser
install or download is needed.

## Rebaselining (`VISUAL_UPDATE=1`)

```bash
VISUAL_UPDATE=1 npm run test:visual -w @opensesame/visual-contract
```

In this mode, `src/compare.ts` skips the pixel comparison entirely and
overwrites `tests/visual-contract/baselines/<name>.png` in place with the freshly
captured screenshot for every screen in the suite.

**Rebaselining must be an intentional, reviewed action — never something a
routine, a bot, or CI runs silently.** The whole point of this contract is
that a baseline only moves when a human looked at the new pixels and decided
they're correct. In practice that means:

- Run `VISUAL_UPDATE=1 npm run test:visual` locally, deliberately, because a
  design change under `apps/pages` is expected to move one or more of the
  six screens.
- The result is a set of changed PNGs under `tests/visual-contract/baselines/`.
  `git diff --stat` makes that change visible in size/line terms even though
  the content itself is binary — review the actual images (e.g. in the PR's
  file diff viewer, or by opening them) before committing.
- Never wire `VISUAL_UPDATE=1` into a scheduled job, a pre-commit hook, or
  any other unattended path. If a run needs rebaselining, that is a decision
  for the person (or the orchestrating step) reviewing the diff, not a
  default this package should reach for on its own.

## Known caveats (read before trusting a "pass")

- **A mostly-empty screen is cheap to match.** The first budget is a share of
  all pixels, and these screens are mostly paper: a capture of a blank frame
  once passed `pages-mobile` inside 1.5%. `src/compare.ts` therefore also
  measures the diff against the content pixels alone (the 5% budget above),
  and each capture asserts its landmark (the door's card, passkey chooser, `.vault`)
  is visible immediately before and after the screenshot. Keep that when
  adding a screen.
- **Motion is frozen for capture.** An init script sets `animation: none` and
  `transition: none`, so the `.unlock__card` settle and the wordmark's slot
  reel stand on their final frame (the reel's letters are its static state,
  `apps/pages/src/components/wordmark.css`). Every capture waits for
  `document.fonts.ready`. Pages uses the system font stacks, answered here by
  `fonts.conf`, plus the self-hosted Share Tech Mono of the wordmark, so there
  is no webfont network dependency. Two consecutive runs reproduce five of the six
  captures byte for byte; `pages-mobile` varies by about 200 pixels of
  antialiasing in the wordmark (0.06%, far inside the budget).
- **Resolved: desktop viewport now matches the checked-in baselines.** This
  package was originally speced with a 1280×800 desktop viewport, but the
  six PNGs in `tests/visual-contract/baselines/` were measured (via their PNG
  `IHDR` chunk) at **1440×900** for all three desktop shots
  (`pages-desktop.png`, `vault-unlock-desktop.png`,
  `vault-list-desktop.png`) — the baselines are the design contract, so
  `playwright.config.ts`'s `desktop` project viewport was corrected to
  1440×900 to match rather than rebaselining. The three mobile baselines
  are 390×844, which already matched this suite's mobile viewport.
- **Resolved: mobile browser engine and pixel density.**
  `devices["iPhone 13"]` sets `defaultBrowserType: "webkit"` to emulate
  real Mobile Safari, but only Chromium is preinstalled in this repo's
  environments — that mismatch surfaced as every mobile test failing to
  even launch a browser (`browserType.launch: Target page, context or
  browser has been closed`). The `mobile` project now forces
  `defaultBrowserType: "chromium"` while keeping the device's UA/viewport/
  touch properties. Separately, the same preset's `deviceScaleFactor: 3`
  tripled every mobile capture's resolution past the checked-in
  390×844 baselines (a distinct "dimensions don't match" failure from a
  real pixel-content mismatch) — pinned to `deviceScaleFactor: 1` to match.
  A `webServer` config specifying both `port` and `url` (invalid in
  Playwright 1.55.1) and a root-in-container Chromium sandbox failure
  (`--no-sandbox`, gated to an actual root check, not just present
  unconditionally) were fixed the same way — real infrastructure bugs
  caught by actually running the suite, not guessed at.

## Baseline provenance

The six baselines were rebaselined during this build-out's integration
pass (`VISUAL_UPDATE=1`, see git history) after the very first real run
against a live build. Every original baseline predated changes visible in
the diff — most strikingly, `pages-desktop.png`/`pages-mobile.png` were
screenshots of an entirely different, since-abandoned dark navy/yellow
"NEXT DECISION" surface, not a rendering of the then-current teal unlock
screen at all; the `vault-unlock-*`
and `vault-list-*` baselines were stale by smaller, genuine content/copy
changes (e.g. the unlock screen's security-transparency copy grew a
"PIN ≥ 6 chars, salted PBKDF2" clause after those baselines were captured).
None of the differences traced back to this build-out's own changes
(telemetry wiring, a11y fixes) — every diff was inspected visually before
rebaselining, per the rule above that a baseline update must be
intentional and reviewed, not blind.

**2026-09-27.** All six were re-seeded from `main` at `3a832827` plus the fix
below, after each failure was read. They predated, by a month of deliberate
product changes: the front door as the first screen (ADR 0115, `20d3c0fb`),
the slot-reel wordmark (DESIGN.md § Mark, `b8d2048e`), the release notes
beside the gate and the pad moved onto the card (`ed1d403d`), "Reset this
browser?" on the lock screens (`3a832827`), the phone chrome without a tab
bar or statusline (`4358f7fe`), the command bar (`e48fb139`), the Activity
section (`424bc48c`), hidden `trash/` (`34e46bc9`), and `-` for an empty
count (`b13e1f6a`). One difference was a regression, not a design change:
`ed1d403d` left the phone block's own gutter in place, so the seal and unlock
forms sat 20px further in on each side than the front door (at 320px the
theme key covered the wordmark's last letter). That was fixed in
`apps/pages/src/screens/unlock.css` before re-seeding; evidence in
[historical evidence](https://github.com/OpenSesame-Labs/OpenSesame/tree/fd554446241e32962e82763ddb772f9420096279/docs/evidence/2026-09-27-unlock-phone-gutter/). The spec had also drifted:
`pages-*` could capture the blank frame of a service-worker reload, and it
mocked Host and Identity APIs Pages no longer calls.

**2026-09-28.** Three re-seeded after reading each diff (ADR 0150):
`pages-desktop.png`/`pages-mobile.png` because the front door is now two
roads — Set up your own, Join a session — with guest as the corner Skip and
no sign-in panel; `vault-unlock-desktop.png` only because the release notes
beside the seal form changed two lines of copy. The seal form itself did not
move. The other three still match. Re-seeded the same day for one more
release-notes line (live sessions pair browsers directly, with no server);
nothing else moved. Re-seeded again the same day: the release notes now list
live sessions under Works (directly, or through a tunnel address, TURN server
or code carrier the owner names) rather than under In progress.

**2026-10-05.** Four baselines were deliberately regenerated and reviewed against
latest main after the customer-envelope integration: `pages-desktop.png`,
`pages-mobile.png`, `vault-unlock-mobile.png`, and `vault-list-mobile.png`.
The existing September 28 images predated the reset removal on the front door
(`2716fa064`, #618), the help key on gate screens (`bf096cb53`, #709), and the
phone pane, touch copy, and floating Add button changes (`f2c35f05f`, #632;
`4ba0d48d9`, #660; `db3e7a784`, #698). Those UI changes were already on main;
this encryption change does not introduce them. The desktop seal and list
baselines already passed and were retained. Every changed PNG was opened and
checked against the production UI before a fresh normal comparison run passed
all six screens (27.5 seconds, `VISUAL_UPDATE` unset).
Pixel and content thresholds, font handling, dimensions, and screenshot
comparison logic were not changed. The harness now binds its preview to the
same IPv4 address it probes, and opens the phone's All items list from its
section tree before capturing that list.

**2026-10-08.** A fresh, separate production build of main at `3b2729f73`
reproduced five pixel failures with the corrected enrollment journey. Each
baseline and actual capture was opened and reviewed before copying only those
five captures: front door and seal form at desktop/phone, plus the phone vault
list. Main had already removed master-password enrollment (`8b6499cb4`, #763),
changed gate alignment and collapsed stacked release notes (`9c0eca722`, #769),
kept wide release notes open (`2fe44676b`, #778), and added the seal screen's
Join entry (`6ddaad5a1`, #798). The phone vault header and square controls also
matched that untouched base build. The desktop vault-list baseline passed and
was retained. The spec now follows the real PIN seal instead of waiting for
removed master-password fields. A normal comparison against the connector
branch then passed all six screens with Chrome for Testing 153.0.8010.12,
`VISUAL_UPDATE` unset. Pixel/content thresholds, dimensions, fonts and
comparison code remain unchanged.

**2026-10-26.** Five fixtures were deliberately refreshed after the complete
repository gate exposed stale references: both front-door and PIN-seal screens,
plus the desktop vault list. Separate production builds of main `427d8921c`
and the CI follow-up `8edaccd78`, walked through the unchanged enrollment journey
with Chromium 151.0.7922.173, produced pixel-identical captures for all six
screens. Each old baseline and actual capture was opened and reviewed.
The existing UI already has the Release Notes title and version/Latest panels,
stacked PIN fields, lower desktop seal card and centered dial from `2da62c518`,
and the unified session header from `7a3d98ef1`. The old fixtures predate those
layouts. The mobile vault-list reference remains within both comparison budgets
and was retained. Local captures also match the failed hosted Chrome 155
captures within the existing budgets. No application UI, threshold, font,
viewport, enrollment assertion or comparison logic changed.

**2026-12-23.** All six fixtures were deliberately refreshed. They predated
main's keyboard-first front door and vault (`5b09b6fff`, #3007), and the spec
still waited for the empty list's old "Nothing here" heading and for an item
button on the phone's section tree, which offers "New vault" instead
(`87f32dd61`, #3025; `VaultSection.phone.test.tsx`). Separate production builds
of main `b4a4945aa` and the dependency update, captured with the same Chromium,
matched exactly on four screens and within 0.06% on the desktop front door, the
wordmark antialiasing noted above. The phone vault list was not captured from
main, whose build was compared before the spec's phone steps were corrected.
The spec now parks the pointer before each capture and waits for the phone's
backup offer: the last tap used to leave a random button drawn as hovered.
Three runs then reproduced all six captures byte for byte. Each old fixture and
new capture was opened and reviewed, and a normal run then passed all six. No application UI, threshold, font, viewport or comparison
logic changed.

**2026-12-27.** All six fixtures were deliberately refreshed. They predated
the create page with a password on it (`38199cd69`, #3089), the plainer words
on the device-key form (`a1f9929c5`, #3098), and an empty vault that starts
with passwords on and offers a walkthrough. The spec still waited for "Seal
with PIN", "Seal this device" and the phone's old backup tip. The app's own
source is identical to main's in this change, so one production build of it was
captured. The spec now waits for the walkthrough offer and for the bell to
clear before the vault capture: both arrive within three seconds of the seal,
and an earlier capture showed the page without them. Three further runs, on a
busy machine, reproduced all six captures byte for byte. Each old fixture and
new capture was opened and reviewed. The desktop vault list was captured again
after main shortened a new vault's starting list (`0d2a454e6`, #3168). No
application UI, threshold, font, viewport or comparison logic changed.

**2026-12-27, a shorter first screen.** The two vault-list fixtures were
deliberately refreshed; the other four still matched and were kept. A new
vault now lists the everyday kinds of item only, names its owner "you", and no
longer shows a walkthrough offer above an empty page that makes the same offer
(ADR 0232). The spec checks that the page makes it once. Both old fixtures and
new captures were opened and reviewed, and a normal run then passed all six.
No threshold, font, viewport or comparison logic changed.

**2026-12-27, one set of fonts.** All six fixtures were deliberately
refreshed because the suite now draws with `fonts.conf`. The previous ones came
from a container whose own font rules answer the sans stack with Inter; the
hosted runner answers it with Liberation Sans, so the weekly's four front-door
and PIN captures wrapped at other places and failed. With the file in place the
container reproduced the runner's four failures against the old fixtures. The
new fixtures equal the runner's own captures pixel for pixel on the three phone
screens and within 0.36% on the three desktop ones, which were taken before the
runner had the file. Each old fixture and new capture was opened and reviewed,
and two normal runs then passed all six. No application UI, threshold, viewport
or comparison logic changed.

**2026-12-29.** Five fixtures were deliberately refreshed; the phone vault list
still matched exactly and was kept. The front door and the passkey form now say
the same in fewer words (`43ea9608e`, #3514), a phone draws the wordmark once as
a still vector mark (`97ccf335e`, #3503), and the empty vault's hint is one
sentence. Each old fixture and new capture was opened and reviewed, and a normal
run then passed all six. No application UI, threshold, font, viewport or
comparison logic changed.

## What the orchestrator should do next

If `apps/pages` changes in a way that's expected to alter its rendering,
run `npm run test:visual`, -w @opensesame/visual-contract inspect any
failure's `output/*-actual.png` / `*-diff.png` against the current
`tests/visual-contract/baselines/*.png`, and only rebaseline
(`VISUAL_UPDATE=1 npm run test:visual`) the specific screens that legitimately
moved — reviewing the six PNGs in the resulting diff before committing,
exactly as this package's own integration pass did.
