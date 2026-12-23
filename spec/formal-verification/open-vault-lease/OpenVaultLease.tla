---------------------------- MODULE OpenVaultLease ----------------------------
EXTENDS Naturals
\* vault-shared-locks.ts: one tomb. TLC checks a few tabs and generations;
\* IndInv below leaves all three limits arbitrary.

CONSTANTS
  \* @type: Int;
  MaxLive,
  \* @type: Int;
  MaxStale,
  \* @type: Int;
  MaxGen

VARIABLES
  \* @type: Int;
  count,       \* openLeaseCounts for the tomb (drops when release() starts)
  \* @type: Int;
  gen,         \* leaseGeneration
  \* @type: Int;
  live,        \* current-generation acquires not yet finished releasing
  \* @type: Int;
  stale,       \* stale release() calls pending (noop on count when correct)
  \* @type: Int;
  releasing,   \* tabs mid release(): count drops before the Web Lock is done
  \* @type: Int;
  lockHeld,    \* shared Web Locks still held (acquired with the lease)
  \* @type: Bool;
  exclusiveOk  \* exclusive destroy was offered and succeeded (count was 0)

vars == <<count, gen, live, stale, releasing, lockHeld, exclusiveOk>>

TypeOK ==
  /\ live \in 0..MaxLive
  /\ releasing \in 0..MaxLive
  /\ lockHeld \in 0..MaxLive
  /\ count \in 0..MaxLive
  /\ live + releasing <= MaxLive
  /\ stale \in 0..MaxStale
  /\ gen \in 0..MaxGen
  /\ exclusiveOk \in BOOLEAN

Init ==
  /\ count = 0
  /\ gen = 0
  /\ live = 0
  /\ stale = 0
  /\ releasing = 0
  /\ lockHeld = 0
  /\ exclusiveOk = FALSE

Acquire ==
  /\ live + releasing < MaxLive
  /\ live' = live + 1
  /\ count' = count + 1
  /\ lockHeld' = lockHeld + 1
  /\ exclusiveOk' = FALSE
  /\ UNCHANGED <<gen, stale, releasing>>

BeginReleaseCurrent ==
  /\ live > 0
  /\ live' = live - 1
  /\ releasing' = releasing + 1
  /\ count' = count - 1
  /\ UNCHANGED <<gen, stale, lockHeld, exclusiveOk>>

CompleteReleaseCurrent ==
  /\ releasing > 0
  /\ releasing' = releasing - 1
  /\ lockHeld' = lockHeld - 1
  /\ UNCHANGED <<count, gen, live, stale, exclusiveOk>>

ReleaseStale ==
  /\ stale > 0
  /\ stale' = stale - 1
  /\ UNCHANGED <<count, gen, live, releasing, lockHeld, exclusiveOk>>

ForgetLeases ==
  /\ stale + live + releasing <= MaxStale
  /\ gen < MaxGen
  /\ stale' = stale + live + releasing
  /\ live' = 0
  /\ releasing' = lockHeld
  /\ count' = 0
  /\ gen' = gen + 1
  /\ exclusiveOk' = FALSE
  /\ UNCHANGED <<lockHeld>>

\* withExclusiveOpenLease: throws VaultStoreConflictError when count > 0.
TryExclusiveDestroy ==
  /\ count = 0
  /\ lockHeld = 0
  /\ exclusiveOk' = TRUE
  /\ UNCHANGED <<count, gen, live, stale, releasing, lockHeld>>

AfterForgetAcquire ==
  /\ count = 0
  /\ stale > 0
  /\ Acquire

CountMatchesLiveCount ==
  /\ (count > 0 => count = live)
  /\ (count = 0 => releasing = lockHeld)

\* Exclusive destroy is only offered when no tab counts the tomb open.
DestroyOnlyAtZero ==
  exclusiveOk => count = 0

NoDestroyWhileCountedOpen == count > 0 => ~exclusiveOk

\* releaseCount drops before held settles; exclusive must wait for the lock too.
NoExclusiveWhileLockHeld == exclusiveOk => lockHeld = 0

\* Laws. Each is written from the claim, not from the action that satisfies
\* it, so a fault in an action has a second statement to disagree with.

\* A release from a forgotten generation counts for nothing.
StaleReleaseChangesNoCountStep ==
  stale' < stale => count' = count /\ lockHeld' = lockHeld
StaleReleaseChangesNoCount == [][StaleReleaseChangesNoCountStep]_vars

\* Destroy is granted only when no tab counts the tomb and no lock is held.
DestroyGrantedOnlyWhenFreeStep ==
  ~exclusiveOk /\ exclusiveOk' => count = 0 /\ live = 0 /\ lockHeld = 0
DestroyGrantedOnlyWhenFree == [][DestroyGrantedOnlyWhenFreeStep]_vars
FreeTombCanBeDestroyed ==
  [](count = 0 /\ lockHeld = 0 => ENABLED (TryExclusiveDestroy /\ exclusiveOk'))

Next ==
  \/ Acquire
  \/ BeginReleaseCurrent
  \/ CompleteReleaseCurrent
  \/ ReleaseStale
  \/ ForgetLeases
  \/ TryExclusiveDestroy
  \/ AfterForgetAcquire

Spec == Init /\ [][Next]_vars

\* Inductive proof for any number of tabs, stale releases and generations.

ConstInit == MaxLive \in Nat /\ MaxStale \in Nat /\ MaxGen \in Nat

IndInv ==
  /\ count \in Nat
  /\ gen \in Nat
  /\ live \in Nat
  /\ stale \in Nat
  /\ releasing \in Nat
  /\ lockHeld \in Nat
  /\ exclusiveOk \in BOOLEAN
  /\ gen <= MaxGen
  /\ stale <= MaxStale
  /\ live + releasing <= MaxLive
  \* The count is exactly the live leases; a lock outlives its lease's count.
  /\ count = live
  /\ lockHeld = live + releasing
  /\ exclusiveOk => lockHeld = 0
====
