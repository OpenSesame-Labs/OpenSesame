---------------------- MODULE PasskeyCredentialRace ----------------------
EXTENDS Integers, FiniteSets

\* One credential ID, competing verification attempts, replacements and
\* signature counters. TLC checks two attempts, one replacement and counters
\* up to one; IndInv below leaves the number of
\* replacements and the counters arbitrary. An authenticator that reports no
\* counter is NoCounter.
\* Registration generations are assumed unique, and store operations atomic.
\* Cryptography is an external Boolean; success is checked at the atomic
\* confirmation, not a promise of revocation after that confirmation.

CONSTANTS
  \* @type: Set(Str);
  Callers,
  \* @type: Int;
  MaxGeneration,
  \* @type: Int;
  MaxCounter

Owners == {"alice", "bob"}
Phases == {"idle", "checking", "accepted", "rejected"}
NoCounter == -1

VARIABLES
  \* @type: Bool;
  present,
  \* @type: Int;
  generation,
  \* @type: Str;
  owner,
  \* @type: Int;
  counter,
  \* @type: Str -> Str;
  phase,
  \* @type: Str -> Int;
  readGeneration,
  \* @type: Str -> Str;
  readOwner,
  \* @type: Str -> Int;
  finishGeneration,
  \* @type: Str -> Bool;
  acceptedLive,
  \* @type: Str -> Int;
  acceptedCounter,
  \* @type: Bool;
  removalAuthorized,
  \* @type: Str;
  action
vars == <<present, generation, owner, counter, phase, readGeneration,
          readOwner, finishGeneration, acceptedLive, acceptedCounter, removalAuthorized, action>>

Init == /\ present = TRUE /\ generation = 1 /\ owner = "alice" /\ counter = 0
        /\ phase = [c \in Callers |-> "idle"]
        /\ readGeneration = [c \in Callers |-> 1]
        /\ readOwner = [c \in Callers |-> "alice"]
        /\ finishGeneration = [c \in Callers |-> 1]
        /\ acceptedLive = [c \in Callers |-> TRUE]
        /\ acceptedCounter = [c \in Callers |-> NoCounter]
        /\ removalAuthorized = TRUE /\ action = "init"

Begin(c) ==
  /\ phase[c] = "idle" /\ present
  /\ phase' = [phase EXCEPT ![c] = "checking"]
  /\ readGeneration' = [readGeneration EXCEPT ![c] = generation]
  /\ readOwner' = [readOwner EXCEPT ![c] = owner]
  /\ action' = "begin"
  /\ UNCHANGED <<present, generation, owner, counter, finishGeneration, acceptedLive,
                 acceptedCounter, removalAuthorized>>

Finish(c, nextCounter, valid) ==
  /\ phase[c] = "checking" /\ nextCounter \in NoCounter..MaxCounter /\ valid \in BOOLEAN
  /\ LET current == present /\ generation = readGeneration[c]
         acceptable == nextCounter = NoCounter \/
                       (nextCounter = 0 /\ counter = 0) \/
                       (nextCounter > 0 /\ counter < nextCounter)
         success == valid /\ current /\ acceptable
     IN /\ phase' = [phase EXCEPT ![c] = IF success THEN "accepted" ELSE "rejected"]
        /\ acceptedLive' = [acceptedLive EXCEPT ![c] =
             IF success THEN present /\ generation = readGeneration[c] /\ owner = readOwner[c]
             ELSE @]
        /\ acceptedCounter' = [acceptedCounter EXCEPT ![c] =
             IF success THEN nextCounter ELSE @]
        /\ finishGeneration' = [finishGeneration EXCEPT ![c] = generation]
        /\ counter' = IF success /\ nextCounter > 0 THEN nextCounter ELSE counter
  /\ action' = "finish"
  /\ UNCHANGED <<present, generation, owner, readGeneration, readOwner,
                 removalAuthorized>>

Remove(person) ==
  /\ present /\ person = owner
  /\ present' = FALSE /\ removalAuthorized' = (person = owner)
  /\ action' = "remove"
  /\ UNCHANGED <<generation, owner, counter, phase, readGeneration, readOwner,
                 finishGeneration, acceptedLive, acceptedCounter>>

Register(person) ==
  /\ ~present /\ generation < MaxGeneration
  /\ present' = TRUE /\ generation' = generation + 1 /\ owner' = person /\ counter' = 0
  /\ action' = "register"
  /\ UNCHANGED <<phase, readGeneration, readOwner, finishGeneration, acceptedLive,
                 acceptedCounter, removalAuthorized>>

Next == (\E c \in Callers: Begin(c)) \/
        (\E c \in Callers, n \in NoCounter..MaxCounter, valid \in BOOLEAN: Finish(c, n, valid)) \/
        (\E person \in Owners: Remove(person) \/ Register(person))
Spec == Init /\ [][Next]_vars

TypeOK == /\ present \in BOOLEAN /\ generation \in 1..MaxGeneration /\ owner \in Owners
          /\ counter \in 0..MaxCounter /\ phase \in [Callers -> Phases]
          /\ readGeneration \in [Callers -> 1..MaxGeneration]
          /\ readOwner \in [Callers -> Owners]
          /\ finishGeneration \in [Callers -> 1..MaxGeneration]
          /\ acceptedLive \in [Callers -> BOOLEAN]
          /\ acceptedCounter \in [Callers -> NoCounter..MaxCounter]
          /\ removalAuthorized \in BOOLEAN
          /\ action \in {"init", "begin", "finish", "remove", "register"}

AcceptedLiveAtConfirmation ==
  \A c \in Callers: phase[c] = "accepted" => acceptedLive[c]
RemovalWasAuthorized == removalAuthorized
PositiveCounterSpentOncePerGeneration ==
  \A a, b \in Callers: (a # b /\ phase[a] = "accepted" /\ phase[b] = "accepted" /\
    acceptedCounter[a] > 0 /\ acceptedCounter[a] = acceptedCounter[b]) =>
    readGeneration[a] # readGeneration[b]
\* Stated over the step, not over acceptedLive, which the model itself writes.
AcceptanceIsEarned ==
  [][\A c \in Callers: phase[c] # "accepted" /\ phase'[c] = "accepted" =>
       /\ present /\ generation = readGeneration[c] /\ owner = readOwner[c]
       /\ acceptedCounter'[c] = 0 => counter = 0
       /\ acceptedCounter'[c] > 0 => counter < acceptedCounter'[c] /\ counter' = acceptedCounter'[c]]_vars
InvalidNeverAccepted ==
  [][\A c \in Callers, n \in NoCounter..MaxCounter:
       Finish(c, n, FALSE) => phase'[c] = "rejected" /\ UNCHANGED <<counter, acceptedCounter>>]_vars
ValidAttemptAccepted ==
  [][\A c \in Callers, n \in NoCounter..MaxCounter:
       Finish(c, n, TRUE) /\ present /\ generation = readGeneration[c] /\
         (n = NoCounter \/ n > counter \/ (n = 0 /\ counter = 0)) =>
           phase'[c] = "accepted" /\ acceptedCounter'[c] = n]_vars
AttemptRunsOnce == [][\A c \in Callers: phase'[c] = "checking" => phase[c] \in {"idle", "checking"}]_vars
StoreChangesTakeEffect ==
  [][(action' = "remove" => ~present') /\ (action' = "register" => present')]_vars

\* Reachability controls for the fault tests.
AcceptanceUnreachable == \A c \in Callers: phase[c] # "accepted"
ReplacementRejectionUnreachable ==
  ~(\E c \in Callers: readGeneration[c] = 1 /\ finishGeneration[c] = 2 /\ phase[c] = "rejected")

\* Inductive proof for any number of replacements and any signature counter,
\* over at most four concurrent attempts.

ConstInit ==
  /\ Callers \in SUBSET {"first", "second", "third", "fourth"}
  /\ MaxGeneration \in Nat /\ MaxGeneration >= 1
  /\ MaxCounter \in Nat

IndInv ==
  /\ present \in BOOLEAN
  /\ generation \in Nat
  /\ owner \in Owners
  /\ counter \in Nat
  /\ phase \in [Callers -> Phases]
  /\ readGeneration \in [Callers -> Nat]
  /\ readOwner \in [Callers -> Owners]
  /\ finishGeneration \in [Callers -> Nat]
  /\ acceptedLive \in [Callers -> BOOLEAN]
  /\ acceptedCounter \in [Callers -> Int]
  /\ removalAuthorized \in BOOLEAN
  /\ action \in {"init", "begin", "finish", "remove", "register"}
  /\ 1 <= generation /\ generation <= MaxGeneration
  /\ counter <= MaxCounter
  /\ \A c \in Callers:
       /\ 1 <= readGeneration[c] /\ readGeneration[c] <= generation
       /\ 1 <= finishGeneration[c] /\ finishGeneration[c] <= generation
       /\ NoCounter <= acceptedCounter[c] /\ acceptedCounter[c] <= MaxCounter
       \* A generation has one owner for its whole life.
       /\ readGeneration[c] = generation => readOwner[c] = owner
       \* The stored counter is never behind one this generation has spent.
       /\ phase[c] = "accepted" /\ readGeneration[c] = generation =>
            acceptedCounter[c] <= counter
  /\ AcceptedLiveAtConfirmation
  /\ RemovalWasAuthorized
  /\ PositiveCounterSpentOncePerGeneration
=============================================================================
