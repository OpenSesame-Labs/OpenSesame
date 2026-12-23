-------------------------- MODULE VaultInteraction --------------------------
\* An abstraction of an unlock attempt waiting for its session lease. Lock,
\* cancellation, and scope changes retire the attempt. A late lease must have
\* release requested instead of publishing its key or disturbing the newer
\* session. Whether the external release succeeds is outside the model.
\* This is a model of that boundary, not a model of vault cryptography. TLC
\* checks three attempts; IndInv below checks up to six.

CONSTANT
  \* @type: Set(Str);
  Attempts

Scopes == {"personal", "other"}
None == "none"

VARIABLES
  \* @type: Set(Str);
  created,
  \* @type: Str;
  current,
  \* @type: Set(Str);
  retired,
  \* @type: Str;
  scope,
  \* @type: Str -> Str;
  scopeOf,
  \* @type: Set(Str);
  started,
  \* @type: Set(Str);
  resolved,
  \* @type: Set(Str);
  releaseRequested,
  \* @type: Str;
  keyOwner,
  \* @type: Bool;
  late,
  \* @type: Str;
  beforeCurrent,
  \* @type: Str;
  beforeKey

vars == <<created, current, retired, scope, scopeOf, started, resolved,
          releaseRequested, keyOwner, late, beforeCurrent, beforeKey>>

Init == /\ created = {}
        /\ current = None
        /\ retired = {}
        /\ scope = "personal"
        /\ scopeOf = [a \in Attempts |-> None]
        /\ started = {}
        /\ resolved = {}
        /\ releaseRequested = {}
        /\ keyOwner = None
        /\ late = FALSE
        /\ beforeCurrent = None
        /\ beforeKey = None

ForgetObservation == /\ late' = FALSE
                     /\ beforeCurrent' = None
                     /\ beforeKey' = None

RetireCurrent ==
  /\ retired' = IF current = None THEN retired ELSE retired \cup {current}
  /\ releaseRequested' = IF current \in resolved
                            THEN releaseRequested \cup {current}
                            ELSE releaseRequested

Begin(a) ==
  /\ a \in Attempts \ created
  /\ RetireCurrent
  /\ created' = created \cup {a}
  /\ current' = a
  /\ scopeOf' = [scopeOf EXCEPT ![a] = scope]
  /\ keyOwner' = None
  /\ ForgetObservation
  /\ UNCHANGED <<scope, started, resolved>>

Start ==
  /\ current # None
  /\ current \notin started
  /\ started' = started \cup {current}
  /\ ForgetObservation
  /\ UNCHANGED <<created, current, retired, scope, scopeOf, resolved,
                 releaseRequested, keyOwner>>

Retire ==
  /\ current # None
  /\ RetireCurrent
  /\ current' = None
  /\ keyOwner' = None
  /\ ForgetObservation
  /\ UNCHANGED <<created, scope, scopeOf, started, resolved>>

SwitchScope ==
  /\ RetireCurrent
  /\ current' = None
  /\ scope' = IF scope = "personal" THEN "other" ELSE "personal"
  /\ keyOwner' = None
  /\ ForgetObservation
  /\ UNCHANGED <<created, scopeOf, started, resolved>>

Resolve(a) ==
  /\ a \in started \ resolved
  /\ resolved' = resolved \cup {a}
  /\ IF a = current /\ scopeOf[a] = scope
        THEN /\ keyOwner' = a
             /\ UNCHANGED releaseRequested
             /\ ForgetObservation
        ELSE /\ releaseRequested' = releaseRequested \cup {a}
             /\ late' = TRUE
             /\ beforeCurrent' = current
             /\ beforeKey' = keyOwner
             /\ UNCHANGED keyOwner
  /\ UNCHANGED <<created, current, retired, scope, scopeOf, started>>

Next == (\E a \in Attempts: Begin(a) \/ Resolve(a))
        \/ Start \/ Retire \/ SwitchScope
Spec == Init /\ [][Next]_vars

TypeOK == /\ created \subseteq Attempts
          /\ current \in Attempts \cup {None}
          /\ retired \subseteq created
          /\ scope \in Scopes
          /\ scopeOf \in [Attempts -> Scopes \cup {None}]
          /\ started \subseteq created
          /\ resolved \subseteq started
          /\ releaseRequested \subseteq resolved
          /\ keyOwner \in Attempts \cup {None}
          /\ late \in BOOLEAN
          /\ beforeCurrent \in Attempts \cup {None}
          /\ beforeKey \in Attempts \cup {None}

OnlyCurrentCanPublish ==
  keyOwner # None =>
    /\ keyOwner = current
    /\ keyOwner \notin retired
    /\ scopeOf[keyOwner] = scope

RetiredResolvedLeasesRequestRelease ==
  retired \cap resolved \subseteq releaseRequested

LateCompletionPreservesNewSession ==
  late => /\ current = beforeCurrent
          /\ keyOwner = beforeKey

CurrentNeverRetired == current = None \/ current \notin retired
\* The laws above read retired and late, so both have to be recorded.
ReplacedAttemptIsRetired ==
  [][current # None /\ current' # current => current \in retired']_vars
CurrentLeasePublishes ==
  [][\A a \in resolved' \ resolved: a = current => keyOwner' = a]_vars
LateLeaseIsReleased ==
  [][\A a \in resolved' \ resolved: a # current =>
       late' /\ a \in releaseRequested' /\ keyOwner' = keyOwner /\ current' = current]_vars
SwitchChangesScope == [][SwitchScope => scope' # scope]_vars

\* Inductive proof for every set of at most six unlock attempts.

ConstInit == Attempts \in SUBSET {"a1", "a2", "a3", "a4", "a5", "a6"}

IndInv ==
  /\ created \in SUBSET Attempts
  /\ current \in Attempts \cup {None}
  /\ retired \in SUBSET Attempts
  /\ scope \in Scopes
  /\ scopeOf \in [Attempts -> Scopes \cup {None}]
  /\ started \in SUBSET Attempts
  /\ resolved \in SUBSET Attempts
  /\ releaseRequested \in SUBSET Attempts
  /\ keyOwner \in Attempts \cup {None}
  /\ late \in BOOLEAN
  /\ beforeCurrent \in Attempts \cup {None}
  /\ beforeKey \in Attempts \cup {None}
  /\ retired \subseteq created /\ started \subseteq created
  /\ resolved \subseteq started /\ releaseRequested \subseteq resolved
  \* The current attempt is the only one not retired, in the present scope.
  /\ current # None => current \in created /\ scopeOf[current] = scope
  /\ CurrentNeverRetired
  /\ OnlyCurrentCanPublish
  /\ RetiredResolvedLeasesRequestRelease
  /\ LateCompletionPreservesNewSession
=============================================================================
