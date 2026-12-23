---------------------------- MODULE TutorialPause ----------------------------
\* A tour speaks only when guidance is not off and this session is not paused.
\* Reload drops the pause and keeps the queued ids. A profile name is not an id.
\* A superseded stop does not queue.

CONSTANTS Goals, Profiles

VARIABLES mode, paused, queue, spoken

vars == <<mode, paused, queue, spoken>>

Modes == {"off", "auto", "offer"}

MaySpeak == mode # "off" /\ ~paused

TypeOK ==
  /\ mode \in Modes
  /\ paused \in BOOLEAN
  /\ queue \subseteq Goals \union Profiles
  /\ spoken \in BOOLEAN

Init ==
  /\ mode = "auto"
  /\ paused = FALSE
  /\ queue = {}
  /\ spoken = FALSE

SetMode(m) ==
  /\ m \in Modes
  /\ mode' = m
  /\ spoken' = IF m = "off" \/ paused THEN FALSE ELSE spoken
  /\ UNCHANGED <<paused, queue>>

PauseSession ==
  /\ ~paused
  /\ paused' = TRUE
  /\ spoken' = FALSE
  /\ UNCHANGED <<mode, queue>>

\* forgetSessionTutorialPause on a new document. The ids stay.
Reload ==
  /\ paused
  /\ paused' = FALSE
  /\ UNCHANGED <<mode, queue, spoken>>

\* queueTutorial keeps only ids the goal registry knows. Anything can be asked.
Queue(id) ==
  /\ id \in Goals \union Profiles
  /\ queue' = IF id \in Goals THEN queue \union {id} ELSE queue
  /\ UNCHANGED <<mode, paused, spoken>>

Speak ==
  /\ spoken' = MaySpeak
  /\ UNCHANGED <<mode, paused, queue>>

Resume(g) ==
  /\ g \in queue
  /\ queue' = queue \ {g}
  /\ UNCHANGED <<mode, paused, spoken>>

\* The product does not call the queue for a stop it takes itself.
Superseded ==
  UNCHANGED vars

NoSpeechWhileQuiet == spoken => MaySpeak

NoProfileStored == queue \intersect Profiles = {}

Next ==
  \/ \E m \in Modes: SetMode(m)
  \/ PauseSession
  \/ Reload
  \/ \E id \in Goals \union Profiles: Queue(id)
  \/ Speak
  \/ \E g \in Goals: Resume(g)
  \/ Superseded

\* Laws. Each is written from the claim, not from the action that satisfies
\* it, so a fault in an action has a second statement to disagree with.

PauseSilences == [][PauseSession => paused' /\ ~spoken']_vars
ReloadKeepsQueue == [][Reload => queue' = queue]_vars
OnlyResumeDequeues ==
  [][\A id \in queue \ queue': Resume(id)]_vars
AskedGoalIsKept == [](\A g \in Goals: ENABLED (Queue(g) /\ g \in queue'))
ReloadEndsThePause == [](paused => ENABLED (Reload /\ ~paused'))

Spec == Init /\ [][Next]_vars

====
