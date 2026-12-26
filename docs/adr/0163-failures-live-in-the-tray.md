# ADR 0163 — A failure lives in the tray, never in a box in the page

- Status: Accepted
- Date: 2026-10-04
- Builds on: [ADR 0158](0158-settings-rows-act-or-are-absent.md) (a screen draws
  nothing it cannot act on), [ADR 0090](0090-static-frontend-complete-without-backend.md)
  (nothing is placed in front of the first screen)

## Context

Nearly every Pages screen carried a red error box. `DESIGN.md`,
`docs/design/controls.md` and AGENTS.md already said a failure is a `StatusMark`
on the thing that failed or a notice in the tray, and `npm run lint:design` ratcheted
`note--err` per file — but the lint matched only that literal class. A dynamic
`note--${tone}` (which `StatusNote` built), a `*__error` paragraph, a
`broker__card--err` card, and any bare `role="alert"` walked past it, so the
rule was written down, enforced against one spelling, and broken in about
forty files.

Moving the sentence into the tray exposed a second gap: the bell lives in the
unlocked shell, so a failure raised on the unlock screen, the front door, the
federated return or an unframed popup would have landed in a tray nobody could
open.

## Decision

1. **A failure is never drawn in the page.** Not as a `note--err`, a dynamic
   note tone, a `*__error` / `*__err` / `*-error` block, a `conn-error` or
   `conn-flash`, a `broker__card--err`, a visible `role="alert"`, or CSS that
   fills a block with the error wash.
2. **The seam is one hook.** `useFailureNotice(id, title, message, tone?)`
   (`apps/pages/src/components/use-failure-notice.ts`), and its component form
   `<FailureNotice>`, mirror a sentence into the tray under a stable `id` —
   a new sentence replaces the old, a cleared one clears it, and a notice
   outlives its screen. `StatusNote` rides the same hook: errors and warnings
   go to the tray, a success stays quiet and inline. The hook also takes
   `{ occurrence, clearOnUnmount }`: a new `occurrence` re-raises an equal
   sentence the person already dismissed, and `clearOnUnmount` takes the notice
   with the component (`StatusNote`, whose callers mount it only while a message
   exists). A changed `id` dismisses the previous id's notice. The tray can offer
   a retry only when the caller supplies one through `setStatusNotice`
   (`retry` / `retryLabel`); the three seam components do not.
3. **A screen with no shell gets the bell.** `NoticeCorner` is mounted by
   `AppRoot` when the unlocked shell is absent and draws only while the tray
   holds something; the shell keeps its own bell and does not mount it. It is a
   right-aligned block in the document flow before the screen body, never a
   fixed overlay, so it cannot rest on a control such as the front door's Skip.
4. **The lint has no ledger.** The count is zero everywhere, so
   `no-in-page-error` (markup) and `no-error-box-css` (CSS) are plain
   failures (`scripts/quality/design-lint-failures.mjs`), pinned by
   `apps/pages/src/screens/setup/failure-contract.test.ts`, which runs the lint
   against each spelling that once got through. A visually-hidden live region is
   the one allowed `role="alert"`; the tray's own card, danger controls, the
   `StatusMark` glyph and `aria-invalid` field borders may carry the error colour.
5. **Tabs share one history, and each saves only its own changes.** The sealed
   tray history belongs to the browser, and each tab holds its own tray
   (`notice-tray-persist.ts`). A save keeps the rows another tab raised and does
   not put back a row another tab dismissed, so dismissing a notice in one tab
   never erases one that only the other has shown. A new outcome that reuses an
   id is a change, and is saved even where the old one was dismissed. (Amended
   2026-12-26.)

## Modal ceremonies

A failure that arises inside an `aria-modal` ceremony sheet cannot rely on the
bell: it is unreachable while the sheet is open. The sheet shows the sentence as
its own status line (`CeremonyShell`'s mark and its top line) and the tray
receives it too. The page-level rule — no box in the page — is unchanged.

## Live validation

Live validation of an unsaved draft is not a failed operation. It is a
`StatusMark` on the field, not a tray notice.

## What counts as a failure

A sweep that moved every sentence that looked like trouble into the tray hid
things a person must read before acting, and a skeptic review found it. The
line is drawn by what the sentence reports:

- **A failure** reports an operation that was attempted and did not succeed
  ("could not read", "refused", "unreachable", a caught error). It goes to the
  tray with a `StatusMark` on the failed row, field or key whose label is the
  same sentence — including the sentence's own next step ("sign in again, then
  try once more"), which travels with it.
- **Stays in the page:** a disclosure the person must read before acting (the
  storage-cannot-persist warning, "answers leave this device", the NIST
  800-63B notice before an address is asked for); guidance and empty-state
  instructions ("assign membership in Identity", "install the type from
  Settings to edit"); a destructive-action confirmation; a live status that
  changes under the person (a lockout countdown, a connection state); and a
  warning that sits beside the only control that repairs it
  (`PasskeyHostNote`'s "Continue on localhost").
- **A notice stays mounted.** `useFailureNotice` dismisses only when its
  message empties while it is still mounted, so a component never returns early
  before it and never mounts it only in the failure branch. Ids are stable and
  keyed by the item, and one failure raises one notice.

## Consequences

- Browser harnesses read the tray (`apps/pages/scripts/lib/tray-contract.mjs`)
  instead of looking for an alert in the page; a keyboard-only journey checks
  the bell's pending state rather than opening it.
- Where a notice was the only explanation on a pre-unlock screen (for example
  an enrolled authenticator with no passkey, PIN or password), the explanation
  is now read from the bell.
- Amber warnings that carry a recovery control or a countdown
  (`PasskeyHostNote`, the lockout, the non-durable-storage warning) are not
  failures in this sense and remain `note--warn`; they are not covered by the
  lint and are the next candidates if the rule is widened.
- `impeccable detect` is third-party and has no custom-rule API; it reads
  `DESIGN.md` as context, and the enforcing gate is `lint:design`, which the
  agent hook and `.githooks/pre-commit` run on every `.tsx` and `.css` edit.
