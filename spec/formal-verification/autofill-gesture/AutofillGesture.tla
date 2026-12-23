---------------------------- MODULE AutofillGesture ----------------------------
EXTENDS Naturals
\* browser-extension-autofill decideFill: fill only with extension gesture.

VARIABLES gesture, topFrame, originOn, entryMatch, askValue, writeValue

vars == <<gesture, topFrame, originOn, entryMatch, askValue, writeValue>>

Init ==
  /\ gesture = FALSE
  /\ topFrame = TRUE
  /\ originOn = TRUE
  /\ entryMatch = TRUE
  /\ askValue = FALSE
  /\ writeValue = FALSE

ExtensionGesture ==
  /\ gesture' = TRUE
  /\ UNCHANGED <<topFrame, originOn, entryMatch, askValue, writeValue>>

PageGesture ==
  /\ gesture' = FALSE
  /\ askValue' = FALSE
  /\ writeValue' = FALSE
  /\ UNCHANGED <<topFrame, originOn, entryMatch>>

NotTopFrame ==
  /\ topFrame' = FALSE
  /\ askValue' = FALSE
  /\ writeValue' = FALSE
  /\ UNCHANGED <<gesture, originOn, entryMatch>>

OriginOff ==
  /\ originOn' = FALSE
  /\ askValue' = FALSE
  /\ writeValue' = FALSE
  /\ UNCHANGED <<gesture, topFrame, entryMatch>>

EntryMismatch ==
  /\ entryMatch' = FALSE
  /\ askValue' = FALSE
  /\ writeValue' = FALSE
  /\ UNCHANGED <<gesture, topFrame, originOn>>

DecideFill ==
  /\ IF /\ gesture /\ topFrame /\ originOn /\ entryMatch
     THEN /\ askValue' = TRUE
          /\ writeValue' = TRUE
     ELSE /\ askValue' = FALSE
          /\ writeValue' = FALSE
  /\ UNCHANGED <<gesture, topFrame, originOn, entryMatch>>

NoFillWithoutGesture == ~gesture => ~askValue /\ ~writeValue
NoFillWithoutTopFrame == ~topFrame => ~askValue /\ ~writeValue
NoFillWithoutOrigin == ~originOn => ~askValue /\ ~writeValue
NoFillWithoutEntryMatch == ~entryMatch => ~askValue /\ ~writeValue

\* Laws. Each is written from the claim, not from the action that satisfies
\* it, so a fault in an action has a second statement to disagree with.

\* Losing a precondition is recorded, and only a gesture can be regained.
WithdrawalIsRecorded ==
  [][/\ (PageGesture => ~gesture')
     /\ (NotTopFrame => ~topFrame')
     /\ (OriginOff => ~originOn')
     /\ (EntryMismatch => ~entryMatch')]_vars
OnlyGestureReturns ==
  [][/\ (topFrame' => topFrame)
     /\ (originOn' => originOn)
     /\ (entryMatch' => entryMatch)]_vars

\* Never filling would satisfy every rule above. An eligible fill proceeds.
EligibleFillProceeds ==
  [](gesture /\ topFrame /\ originOn /\ entryMatch
       => ENABLED (DecideFill /\ askValue' /\ writeValue'))
GestureIsHeard == []ENABLED (ExtensionGesture /\ gesture')

Spec == Init /\ [][ExtensionGesture \/ PageGesture \/ NotTopFrame \/ OriginOff \/ EntryMismatch \/ DecideFill]_vars

====