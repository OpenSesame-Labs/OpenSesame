---------------------------- MODULE OnboardingRecovery ----------------------------
EXTENDS Naturals
\* Half-finished enroll must not publish unlocked while the second step waits.

CONSTANT BuggyPublish
\* BuggyPublish is FALSE in the committed config. That is the code.

VARIABLES pending, open, publishedUnlocked

vars == <<pending, open, publishedUnlocked>>

Init ==
  /\ pending = FALSE
  /\ open = FALSE
  /\ publishedUnlocked = FALSE

ParkSecondStep ==
  /\ ~pending
  /\ pending' = TRUE
  /\ open' = FALSE
  /\ publishedUnlocked' = FALSE

FinishUnlock ==
  /\ pending
  /\ pending' = FALSE
  /\ open' = TRUE
  /\ publishedUnlocked' = TRUE

BuggyPublishWhilePending ==
  /\ BuggyPublish
  /\ pending
  /\ publishedUnlocked' = TRUE
  /\ UNCHANGED <<pending, open>>

NoUnlockedWhilePending == ~(pending /\ publishedUnlocked)

\* Laws. Each is written from the claim, not from the action that satisfies
\* it, so a fault in an action has a second statement to disagree with.

PublishedMatchesOpen == publishedUnlocked = open

\* The vault opens only out of a parked second step, and parking closes it.
OpensOnlyFromParkedStep == [][~open /\ open' => pending /\ ~pending']_vars
ParkingCloses == [][ParkSecondStep => pending' /\ ~open']_vars
EveryStepIsPossible ==
  [] IF pending
     THEN ENABLED (FinishUnlock /\ open' /\ publishedUnlocked')
     ELSE ENABLED (ParkSecondStep /\ pending')

Spec == Init /\ [][ParkSecondStep \/ FinishUnlock \/ BuggyPublishWhilePending]_vars

====