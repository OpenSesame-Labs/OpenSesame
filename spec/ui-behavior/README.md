# UI behavior models and properties

These finite models cover the connector chooser and local GitHub backup
lifecycle, a shared capability switch, support-route context, and retired
vault-unlock attempts, the time a transient notice remains visible while
it is read, and roving keyboard navigation among tabs. Each model states its
own bounds and assumptions. The
[evidence ledger](../formal-verification/README.md) ties individual claims to
the implementation and tests while recording the remaining proof gaps.
The configurations check state invariants, transition laws and that some steps
are possible; they do not establish liveness or fairness.

`ConnectorModes.tla` models two available methods, one unavailable choice and
a group lock. TLC explores all reachable states of that finite model and checks
that the selected method is valid, blocked attempts do not change it, and
allowed attempts take effect. This is a check of the hand-written model, not a
proof of the React implementation. The seeded `fast-check` test in
`ConnectorModes.test.tsx` compares generated interaction sequences with the
same selection and lock rules. The model has no assumptions about provider
credentials, remote configuration, focus, or browser layout.

`ToastReading.tla` models one transient notification with separate pointer
and keyboard-focus states and bounded timer ticks. TLC checks that reading
holds its remaining time, that new text on the same card gets a full interval,
and that it disappears only by dismissal or after its idle time runs out.
`ToastStack.reading.test.tsx` exercises the component with generated input
sequences and controlled timers. The model abstracts event delivery, layout,
the notice tray and screen-reader announcements; it does not prove React
refinement or liveness.
The prerelease job also runs `toast-model-fault.test.mjs`: it changes the
model so both pointer and focus are required to hold time and checks that TLC
rejects that deliberate fault with `ReadingHoldsTime`. A second fault control
checks that TLC rejects updates that do not restart the reading interval.

`RovingTabs.tla` models a stable nonempty set of enabled, mounted tabs, a
controlled selected index and focus moved either externally or by Left, Right,
Home and End. TLC checks key movement, wraparound, focus, and prevention of the
browser default; a fault check catches reversed Left behavior and checks that
wraparound is reachable. An inductive proof covers any number of
tabs. Generated React interactions exercise the actual hook
with one to six tabs and external focus changes. The model assumes the parent
accepts selections and does not cover tab removal, disabled tabs, browser event
delivery or assistive technologies.

To check the model, install Java and download the official
[TLA+ tools 1.7.4 release](https://github.com/tlaplus/tlaplus/releases/tag/v1.7.4).
The runner verifies the jar's SHA-256 and stores TLC's temporary state outside
the repository:

```sh
TLA2TOOLS_JAR=/path/to/tla2tools.jar npm run verify:behavior-models -w @opensesame/pages
```

The runner checks every paired TLA+ model and configuration in this directory
and in `spec/auth-verification`. It fails on missing, unpaired, or nonregular
model files. `verify:ui-model` remains an alias for existing workflows.

The [Calculus of Interfaces](https://calculus-of-interfaces.vercel.app/) is a
useful account of reasoning about interaction; it is a research prototype, not
a tool that automatically proves arbitrary React components. This pilot uses
TLC for the finite model and checks the implementation separately.

## Faults the models' laws missed

`verify:law-strength` breaks each model mechanically
([ADR 0231](../../docs/adr/0231-symbolic-proofs-and-independent-laws.md)). On
2026-12-23 it found 48 faults that no law noticed in the interface models: the
ones here, and `PwaShellReady`, `TutorialPause`, `VaultPresentation` and
`OnboardingRecovery` in `spec/formal-verification`. Each was classified by
comparing its full reachable state graph with the original's, then by writing
the law that should have caught it. 28 are now caught.

| What the missed fault did | Count | Examples |
| --- | --- | --- |
| Allowed something that should not happen | 11 | A disabled backup recorded a successful sync; an open shell closed again; a new notice started out held; moving focus suppressed the browser's own action. |
| Left an action without effect | 8 | A backup could not be turned on; an idle notice never timed out; the current unlock never published its key. |
| Recorded the wrong fact | 9 | A replaced unlock attempt was not marked retired; a late lease was not marked late; pointer and focus events were swapped. |
| Needs no law | 20 | See below. |

These were gaps in the laws, not defects found in the product. Some of the
wrong facts mattered more than they look, because existing laws apply only when
that fact is set: without `late`, `LateCompletionPreservesNewSession` never applies,
and without `activated` no `SharedControl` law does.

The twenty that remain:

| Fault | Why no law is added |
| --- | --- |
| `PwaShellReady`, seven guards; `GitHubConnection` `Configure` and `Confirm`; `TutorialPause` `PauseSession` and `Reload`; `VaultPresentation` `FinishSecondStep` | The state graph is identical: another condition already implies the guard, or the step changes nothing without it. |
| `PwaShellReady` `ActivationCatchUp` and `WaitTimeout`; `VaultPresentation` `Lock`; `OnboardingRecovery` `ParkSecondStep` | The only added steps change nothing: locking a locked vault, parking a parked step. |
| `ToastReading` `Dismiss`; `VaultInteraction` `Start` and `Retire` | Repeating the step changes only the model's own record of the last event. |
| `TutorialPause` `SetMode`: any change of guidance falls silent | Not a promise the product makes. `FirstVisitOffer` withdraws an offer when guidance changes, so a law against it would be false. |

`PwaShellReady` is narrower than `useShellReady` in one way: the hook clears
`timedOut` when activation finishes, and the model keeps it.

## Browser properties

```sh
npm run verify:ui-properties -w @opensesame/pages
npm run verify:ui-properties -w @opensesame/pages -- --self-check
```

Bombadil starts isolated local Vite fixtures that import the real shared
connector chooser, capability switch and roving-tabs hook, then generates
pointer and, for tabs, keyboard actions at phone and desktop widths. The
chooser checks naming, one matching selection, and that locked or unavailable
choices cannot trigger changes. The switch compares requests and visible state
to a separate pointer-intent oracle; an ordinary run must exercise accepted,
rejected, and disabled attempts. No live vault or provider is used. The tab
fixture records keyboard intent before the hook's handler and `tabsCoverage`
requires Left, Right, Home and End in every normal run. The self-check
deliberately introduces a different mismatch for each fixture and must find the
named violation at both widths. Traces are kept in a newly created temporary
directory, whose path is printed. Replay a trace with
`BOMBADIL_REPRODUCE=/path/to/trace-directory`, set `BOMBADIL_WIDTH` to the
original width, and use `BOMBADIL_TARGET=capability-switch` for switch traces
(the default replay target is `connector-modes`), or
`BOMBADIL_TARGET=roving-tabs` for tab traces. `BOMBADIL_TIME_LIMIT` changes
each exploration duration.
Restricted environments that cannot run Chromium's sandbox may set
`BOMBADIL_NO_SANDBOX=1`; the default leaves the sandbox enabled.
The prerelease qualification workflow runs these commands against the candidate
snapshot. They do not gate pull requests or trunk builds.

The SDK agent test checks the control's discoverability and actions in
isolation. It does not register the SDK's unrestricted page-wide agent bridge.
Production agent operations must remain under OpenSesame's consented WebMCP
capabilities and authority checks before any SDK actions are exposed there.
