------------------------ MODULE SamlReplayCustody ------------------------
EXTENDS Integers, FiniteSets

\* One volatile process, two issuers, a set of assertion identifiers, a
\* capacity and a monotonic clock. TLC checks two identifiers, capacity two
\* and times up to three; IndInv below leaves the
\* clock, every expiry and the capacity arbitrary. Claim inputs have already passed
\* signature and protocol validation. Restart clears custody; the model does
\* not assert durability, distributed exclusion or SAML conformance.

CONSTANTS
  \* @type: Set(Str);
  Ids,
  \* @type: Int;
  Capacity,
  \* @type: Int;
  MaxTime

Issuers == {"issuer-a", "issuer-b"}
Keys == Issuers \X Ids
None == -1
\* @type: (<<Str, Str>>) => <<Str, Str>>;
Other(key) == <<IF key[1] = "issuer-a" THEN "issuer-b" ELSE "issuer-a", key[2]>>
\* @type: (<<Str, Str>> -> Int, Int) => Set(<<Str, Str>>);
Active(store, time) == {key \in Keys: store[key] # None /\ store[key] > time}

VARIABLES
  \* @type: <<Str, Str>> -> Int;
  entries,
  \* @type: Int;
  now,
  \* @type: Set(<<Str, Str>>);
  seen,
  \* @type: Bool;
  repeated,
  \* @type: Str;
  action,
  \* @type: Str;
  result,
  \* @type: <<Str, Str>>;
  lastKey,
  \* @type: Int;
  lastExpiry,
  \* @type: Bool;
  hadActive,
  \* @type: Bool;
  hadOther,
  \* @type: Bool;
  wasFull
vars == <<entries, now, seen, repeated, action, result, lastKey, lastExpiry,
          hadActive, hadOther, wasFull>>

Init == /\ entries = [key \in Keys |-> None] /\ now = 0 /\ seen = {}
        /\ repeated = FALSE /\ action = "init" /\ result = "none"
        /\ lastKey = <<"issuer-a", "id-x">> /\ lastExpiry = 0
        /\ hadActive = FALSE /\ hadOther = FALSE /\ wasFull = FALSE

Advance ==
  /\ now < MaxTime /\ now' = now + 1 /\ action' = "advance"
  /\ UNCHANGED <<entries, seen, repeated, result, lastKey, lastExpiry,
                 hadActive, hadOther, wasFull>>

Claim(key, expiry) ==
  /\ key \in Keys /\ expiry \in 0..MaxTime
  /\ LET active == Active(entries, now)
         pruned == [k \in Keys |-> IF k \in active THEN entries[k] ELSE None]
         accepted == expiry > now /\ key \notin active /\ Cardinality(active) < Capacity
     IN /\ hadActive' = (key \in active)
        /\ hadOther' = (Other(key) \in active)
        /\ wasFull' = (Cardinality(active) >= Capacity)
        /\ entries' = IF accepted THEN [pruned EXCEPT ![key] = expiry] ELSE pruned
        /\ seen' = IF accepted THEN seen \cup {key} ELSE seen
        /\ repeated' = (repeated \/ (accepted /\ key \in seen))
        /\ result' = IF accepted THEN "accepted" ELSE "denied"
  /\ lastKey' = key /\ lastExpiry' = expiry /\ action' = "claim"
  /\ UNCHANGED now

Restart ==
  /\ entries' = [key \in Keys |-> None] /\ action' = "restart"
  /\ UNCHANGED <<now, seen, repeated, result, lastKey, lastExpiry,
                 hadActive, hadOther, wasFull>>

Next == Advance \/ Restart \/ (\E key \in Keys, expiry \in 0..MaxTime: Claim(key, expiry))
Spec == Init /\ [][Next]_vars

TypeOK == /\ DOMAIN entries = Keys
          /\ \A key \in Keys: entries[key] \in None..MaxTime
          /\ now \in 0..MaxTime /\ seen \subseteq Keys /\ repeated \in BOOLEAN
          /\ action \in {"init", "advance", "claim", "restart"}
          /\ result \in {"none", "accepted", "denied"}
          /\ lastKey \in Keys /\ lastExpiry \in 0..MaxTime
          /\ hadActive \in BOOLEAN /\ hadOther \in BOOLEAN /\ wasFull \in BOOLEAN
CapacityRespected == Cardinality({key \in Keys: entries[key] # None}) <= Capacity
RetainedReplayDenied == action = "claim" /\ hadActive => result = "denied"
ExpiredAssertionDenied == action = "claim" /\ lastExpiry <= now => result = "denied"
FullCustodyDenies == action = "claim" /\ wasFull => result = "denied"
OtherIssuerPreserved == action = "claim" /\ hadOther => entries[Other(lastKey)] # None /\ entries[Other(lastKey)] > now
AcceptedWasFresh == action = "claim" /\ result = "accepted" => lastExpiry > now /\ ~hadActive /\ ~wasFull
\* Without retention hadActive is never true and RetainedReplayDenied is empty.
AcceptedAssertionIsRetained ==
  action = "claim" /\ result = "accepted" => entries[lastKey] = lastExpiry
UsableAssertionAccepted ==
  action = "claim" /\ lastExpiry > now /\ ~hadActive /\ ~wasFull => result = "accepted"
SeenFollowsAcceptance ==
  [][action' = "claim" => seen' = IF result' = "accepted" THEN seen \cup {lastKey'} ELSE seen]_vars

\* Deliberately false reachability and durability claims for negative controls.
AcceptanceUnreachable == seen = {}
NoReplayAcrossRestartOrExpiry == ~repeated

\* Inductive proof for any clock, any expiry and any capacity, over two issuers
\* and three assertion identifiers. The key set is finite: six keys can fill a
\* capacity of at most six, so filling the production capacity of 1024 is not
\* covered.

ConstInit ==
  /\ Ids = {"id-x", "id-y", "id-z"}
  /\ Capacity \in Nat
  /\ MaxTime \in Nat

IndInv ==
  /\ entries \in [Keys -> Int]
  /\ now \in Nat
  /\ seen \in SUBSET Keys
  /\ repeated \in BOOLEAN
  /\ action \in {"init", "advance", "claim", "restart"}
  /\ result \in {"none", "accepted", "denied"}
  /\ lastKey \in Keys
  /\ lastExpiry \in Nat
  /\ hadActive \in BOOLEAN
  /\ hadOther \in BOOLEAN
  /\ wasFull \in BOOLEAN
  /\ \A key \in Keys: entries[key] >= None /\ entries[key] <= MaxTime
  /\ now <= MaxTime /\ lastExpiry <= MaxTime
  /\ CapacityRespected
  /\ RetainedReplayDenied
  /\ ExpiredAssertionDenied
  /\ FullCustodyDenies
  /\ OtherIssuerPreserved
  /\ AcceptedWasFresh
  /\ AcceptedAssertionIsRetained
  /\ UsableAssertionAccepted
=============================================================================
