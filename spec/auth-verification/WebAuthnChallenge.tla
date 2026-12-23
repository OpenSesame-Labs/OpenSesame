------------------------ MODULE WebAuthnChallenge ------------------------
EXTENDS Naturals, FiniteSets

\* One challenge value and competing assertion attempts in one process: two
\* under TLC, up to six in IndInv below.
\* Issuance happens at most once, so collision resistance and reuse of a value
\* across issuances are assumptions. A successful consume is a snapshot at
\* its read time. The signature check is an external Boolean fact. This does
\* not model registration attestation, transaction digests, authenticator
\* counters, origin/RP checks, distributed stores, or proof of cryptography.

CONSTANT
  \* @type: Set(Str);
  Callers
Purposes == {"authentication", "transaction", "registration"}
Allowed == {"authentication", "transaction"}
Principals == {"unbound", "alice", "bob"}
Times == {"before", "deadline", "after"}
Phases == {"idle", "checking", "accepted", "denied"}

VARIABLES
  \* @type: Bool;
  issued,
  \* @type: Bool;
  present,
  \* @type: Bool;
  spent,
  \* @type: Str;
  purpose,
  \* @type: Str;
  principal,
  \* @type: Str;
  now,
  \* @type: Str -> Str;
  phase,
  \* @type: Str -> Bool;
  observed,
  \* @type: Str -> Str;
  readTime,
  \* @type: Str -> Str;
  requested,
  \* @type: Str -> Str;
  actor,
  \* @type: Str -> Bool;
  signature,
  \* @type: Str;
  action
vars == <<issued, present, spent, purpose, principal, now, phase, observed,
          readTime, requested, actor, signature, action>>

Init == /\ issued = FALSE /\ present = FALSE /\ spent = FALSE
        /\ purpose = "authentication" /\ principal = "unbound" /\ now = "before"
        /\ phase = [caller \in Callers |-> "idle"]
        /\ observed = [caller \in Callers |-> FALSE]
        /\ readTime = [caller \in Callers |-> "before"]
        /\ requested = [caller \in Callers |-> "authentication"]
        /\ actor = [caller \in Callers |-> "alice"]
        /\ signature = [caller \in Callers |-> FALSE]
        /\ action = "init"

Issue(p, owner) ==
  /\ ~issued /\ p \in Purposes /\ owner \in Principals
  /\ issued' = TRUE /\ present' = TRUE /\ purpose' = p /\ principal' = owner
  /\ action' = "issue"
  /\ UNCHANGED <<spent, now, phase, observed, readTime, requested, actor, signature>>

Advance ==
  /\ now # "after"
  /\ now' = IF now = "before" THEN "deadline" ELSE "after"
  /\ action' = "advance"
  /\ UNCHANGED <<issued, present, spent, purpose, principal, phase, observed,
                 readTime, requested, actor, signature>>

Begin(caller) ==
  /\ caller \in Callers /\ phase[caller] = "idle"
  /\ observed' = [observed EXCEPT ![caller] = (present /\ now # "after")]
  /\ readTime' = [readTime EXCEPT ![caller] = now]
  /\ spent' = (spent \/ present)
  /\ present' = FALSE
  /\ phase' = [phase EXCEPT ![caller] = "checking"]
  /\ action' = "begin"
  /\ UNCHANGED <<issued, purpose, principal, now, requested, actor, signature>>

Finish(caller, requestedPurpose, person, validSignature) ==
  /\ caller \in Callers /\ phase[caller] = "checking"
  /\ requestedPurpose \in Purposes /\ person \in {"alice", "bob"}
  /\ validSignature \in BOOLEAN
  /\ requested' = [requested EXCEPT ![caller] = requestedPurpose]
  /\ actor' = [actor EXCEPT ![caller] = person]
  /\ signature' = [signature EXCEPT ![caller] = validSignature]
  /\ phase' = [phase EXCEPT ![caller] =
       IF observed[caller] /\ requestedPurpose \in Allowed /\
          requestedPurpose = purpose /\
          (principal = "unbound" \/ principal = person) /\ validSignature
       THEN "accepted" ELSE "denied"]
  /\ action' = "finish"
  /\ UNCHANGED <<issued, present, spent, purpose, principal, now, observed, readTime>>

Next == (\E p \in Purposes, owner \in Principals: Issue(p, owner)) \/ Advance \/
        (\E caller \in Callers: Begin(caller)) \/
        (\E caller \in Callers, p \in Purposes, person \in {"alice", "bob"},
            valid \in BOOLEAN: Finish(caller, p, person, valid))
Spec == Init /\ [][Next]_vars

TypeOK == /\ issued \in BOOLEAN /\ present \in BOOLEAN /\ spent \in BOOLEAN
          /\ purpose \in Purposes /\ principal \in Principals /\ now \in Times
          /\ phase \in [Callers -> Phases] /\ observed \in [Callers -> BOOLEAN]
          /\ readTime \in [Callers -> Times] /\ requested \in [Callers -> Purposes]
          /\ actor \in [Callers -> {"alice", "bob"}]
          /\ signature \in [Callers -> BOOLEAN]
          /\ action \in {"init", "issue", "advance", "begin", "finish"}

SpentCannotReappear == spent => issued /\ ~present
AtMostOneAcceptance == Cardinality({c \in Callers: phase[c] = "accepted"}) <= 1
AcceptedWasLiveAtRead ==
  \A c \in Callers: phase[c] = "accepted" => observed[c] /\ readTime[c] # "after"
AcceptedPurposeMatches ==
  \A c \in Callers: phase[c] = "accepted" => requested[c] \in Allowed /\ requested[c] = purpose
AcceptedPrincipalMatches ==
  \A c \in Callers: phase[c] = "accepted" => principal = "unbound" \/ principal = actor[c]
AcceptedSignatureValid ==
  \A c \in Callers: phase[c] = "accepted" => signature[c]
IssueStoresChallenge == action = "issue" => issued /\ present
\* The clock visits every instant, so no deadline case goes unexplored.
ClockVisitsEveryInstant ==
  [][action' = "advance" => (now = "before" /\ now' = "deadline") \/
                             (now = "deadline" /\ now' = "after")]_vars

\* Deliberately false reachability claims for negative-control tests.
AcceptanceUnreachable == \A c \in Callers: phase[c] # "accepted"
RegistrationDenialUnreachable ==
  ~(purpose = "registration" /\ \E c \in Callers: phase[c] = "denied" /\ observed[c])

\* Inductive proof for every set of at most six competing callers.

ConstInit == Callers \in SUBSET {"c1", "c2", "c3", "c4", "c5", "c6"}

IndInv ==
  /\ TypeOK
  /\ SpentCannotReappear
  /\ present => issued
  \* Consuming hands the challenge to one caller. This is why one is enough.
  /\ \A a, b \in Callers: observed[a] /\ observed[b] => a = b
  /\ \A c \in Callers:
       /\ observed[c] => spent /\ readTime[c] # "after"
       /\ phase[c] = "idle" => ~observed[c]
       /\ phase[c] = "accepted" => observed[c]
  /\ AcceptedPurposeMatches
  /\ AcceptedPrincipalMatches
  /\ AcceptedSignatureValid
  /\ IssueStoresChallenge
=============================================================================
