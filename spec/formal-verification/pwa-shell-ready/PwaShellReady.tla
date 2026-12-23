---------------------------- MODULE PwaShellReady ----------------------------
EXTENDS Naturals
\* apps/pages/src/bindings/shell-ready.ts computeShellReady

CONSTANT
  \* @type: Int;
  MaxGen

VARIABLES
  \* @type: Str;
  status,          \* "locked" | "unlocked"
  \* @type: Str;
  vault,           \* tomb string when unlocked
  \* @type: Str;
  planVault,       \* "none" or vault id
  \* @type: Int;
  compGen,
  \* @type: Int;
  actGen,
  \* @type: Int;
  opened,          \* 0 = undefined, 1 = null, 2 = matches vault
  \* @type: Bool;
  timedOut,
  \* @type: Bool;
  awaitingPlanActivation

vars == <<status, vault, planVault, compGen, actGen, opened, timedOut, awaitingPlanActivation>>

OpenedMatchesVault == opened = 2

\* Mirrors computeShellReady "ready" branch.
ComputeReady ==
  /\ status = "unlocked"
  /\ planVault = vault
  /\ actGen = compGen

\* Mirrors computeShellReady "waitedOpen" branch (openedVault === vault).
WaitedOpen ==
  /\ status = "unlocked"
  /\ OpenedMatchesVault
  /\ \/ planVault = "none"
     \/ timedOut
     \/ /\ planVault = vault
        /\ ~awaitingPlanActivation

ShellMounted == ComputeReady \/ WaitedOpen

TypeOK ==
  /\ status \in {"locked", "unlocked"}
  /\ vault \in {"personal", "guest", "none"}
  /\ planVault \in {"none", "personal", "guest", "other"}
  /\ compGen \in 0..MaxGen
  /\ actGen \in 0..MaxGen
  /\ opened \in {0, 1, 2}
  /\ timedOut \in BOOLEAN
  /\ awaitingPlanActivation \in BOOLEAN

Init ==
  /\ status = "locked"
  /\ vault = "none"
  /\ planVault = "none"
  /\ compGen = 0
  /\ actGen = 0
  /\ opened = 0
  /\ timedOut = FALSE
  /\ awaitingPlanActivation = FALSE

UnlockPersonal ==
  /\ status = "locked"
  /\ status' = "unlocked"
  /\ vault' = "personal"
  /\ opened' = 0
  /\ timedOut' = FALSE
  /\ awaitingPlanActivation' = FALSE
  /\ UNCHANGED <<planVault, compGen, actGen>>

PlanForPersonal ==
  /\ status = "unlocked"
  /\ vault = "personal"
  /\ compGen < MaxGen
  /\ planVault' = "personal"
  /\ compGen' = compGen + 1
  /\ actGen' = actGen
  /\ awaitingPlanActivation' =
       IF planVault = "none" THEN TRUE ELSE awaitingPlanActivation
  /\ opened' = opened
  /\ UNCHANGED <<status, vault, timedOut>>

\* Render after null-to-plan before activation catches up (useShellReady effect).
ClearAwaitingLatch ==
  /\ status = "unlocked"
  /\ awaitingPlanActivation
  /\ planVault = vault
  /\ actGen < compGen
  /\ ~timedOut
  /\ opened' = 0
  /\ awaitingPlanActivation' = FALSE
  /\ UNCHANGED <<status, vault, planVault, compGen, actGen, timedOut>>

ActivationCatchUp ==
  /\ status = "unlocked"
  /\ planVault = vault
  /\ actGen < compGen
  /\ actGen' = compGen
  /\ awaitingPlanActivation' = FALSE
  /\ UNCHANGED <<status, vault, planVault, compGen, opened, timedOut>>

ReadyOpens ==
  /\ ComputeReady
  /\ opened' = 2
  /\ awaitingPlanActivation' = FALSE
  /\ UNCHANGED <<status, vault, planVault, compGen, actGen, timedOut>>

WaitTimeout ==
  /\ status = "unlocked"
  /\ ~ComputeReady
  /\ ~timedOut
  /\ timedOut' = TRUE
  /\ opened' = 2
  /\ UNCHANGED <<status, vault, planVault, compGen, actGen, awaitingPlanActivation>>

NoAwaitingBeforeMount ==
  awaitingPlanActivation /\ ~timedOut => ~ShellMounted

\* After the shell has opened once, later generations stay mounted across activation.
OpenShellStaysMounted ==
  /\ status = "unlocked"
  /\ OpenedMatchesVault
  /\ planVault = vault
  /\ ~awaitingPlanActivation
  /\ actGen < compGen
  => ShellMounted

\* Laws. Each is written from the claim, not from the action that satisfies
\* it, so a fault in an action has a second statement to disagree with.

ActivationNeverLeads == actGen <= compGen
LockedShellIsNotMounted == status = "locked" => ~ShellMounted

\* The shell first opens on this vault's finished activation or the wait.
OpensOnlyWhenActivatedOrWaitedStep ==
  opened # 2 /\ opened' = 2 =>
    \/ timedOut'
    \/ status = "unlocked" /\ planVault = vault /\ actGen = compGen
OpensOnlyWhenActivatedOrWaited == [][OpensOnlyWhenActivatedOrWaitedStep]_vars

\* Each unlock starts closed, without an earlier unlock's wait.
UnlockStartsClosedStep ==
  status = "locked" /\ status' = "unlocked" =>
    opened' = 0 /\ ~timedOut' /\ ~awaitingPlanActivation'
UnlockStartsClosed == [][UnlockStartsClosedStep]_vars

\* The first plan for an unlocked vault closes the gate until activation.
FirstPlanClosesGateStep ==
  planVault = "none" /\ planVault' # "none" => awaitingPlanActivation'
FirstPlanClosesGate == [][FirstPlanClosesGateStep]_vars

\* The wait is bounded: running out opens the shell.
WaitIsBounded == [][WaitTimeout => timedOut' /\ opened' = 2]_vars
LockedShellHasNotWaited == status = "locked" => opened = 0 /\ ~timedOut
\* This model has no lock action, so nothing in it may close an open shell.
OpenShellNeverCloses == [][opened = 2 => opened' = 2]_vars
\* A later generation does not close the gate again.
OnlyTheFirstPlanCloses ==
  [][~awaitingPlanActivation /\ awaitingPlanActivation' => planVault = "none"]_vars
WaitOnlyWhileOutstanding ==
  [][~timedOut /\ timedOut' => status = "unlocked" /\ ~ComputeReady]_vars
LatchClears ==
  [](awaitingPlanActivation /\ ~timedOut =>
       ENABLED (ClearAwaitingLatch /\ ~awaitingPlanActivation'))

Next ==
  \/ UnlockPersonal
  \/ PlanForPersonal
  \/ ClearAwaitingLatch
  \/ ActivationCatchUp
  \/ ReadyOpens
  \/ WaitTimeout

Spec == Init /\ [][Next]_vars

\* Inductive proof for any number of composition generations.

ConstInit == MaxGen \in Nat

IndInv ==
  /\ status \in {"locked", "unlocked"}
  /\ vault \in {"none", "personal"}
  /\ planVault \in {"none", "personal"}
  /\ compGen \in Nat
  /\ actGen \in Nat
  /\ opened \in {0, 2}
  /\ timedOut \in BOOLEAN
  /\ awaitingPlanActivation \in BOOLEAN
  /\ compGen <= MaxGen
  /\ actGen <= compGen
  /\ status = "locked" =>
       /\ vault = "none" /\ planVault = "none"
       /\ opened = 0 /\ ~timedOut /\ ~awaitingPlanActivation
  /\ status = "unlocked" => vault = "personal"
  \* Until a plan arrives only the wait can have opened the shell, and the
  \* latch means the plan's own activation is still outstanding.
  /\ planVault = "none" =>
       compGen = 0 /\ ~awaitingPlanActivation /\ (opened = 2 => timedOut)
  /\ awaitingPlanActivation => planVault = "personal" /\ actGen < compGen
====
