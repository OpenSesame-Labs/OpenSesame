---------------------------- MODULE ReleasePromotion ----------------------------
EXTENDS Naturals
\* Promotion must authorize the same qualified candidate bytes, not a rewrite.

CONSTANT
  \* @type: Int;
  MaxPublish

VARIABLES
  \* @type: Int;
  publishedId,
  \* @type: Int;
  promotedId,
  \* @type: Bool;
  payloadMatch,
  \* @type: Bool;
  authorized

vars == <<publishedId, promotedId, payloadMatch, authorized>>

Init ==
  /\ publishedId = 0
  /\ promotedId = 0
  /\ payloadMatch = TRUE
  /\ authorized = FALSE

PublishCandidate ==
  /\ publishedId < MaxPublish
  /\ publishedId' = publishedId + 1
  /\ authorized' = FALSE
  /\ UNCHANGED <<promotedId, payloadMatch>>

Promote ==
  /\ promotedId' = publishedId
  /\ IF payloadMatch
     THEN authorized' = TRUE
     ELSE authorized' = FALSE
  /\ UNCHANGED <<publishedId, payloadMatch>>

RewriteVersion ==
  /\ promotedId' = publishedId + 1
  /\ authorized' = FALSE
  /\ UNCHANGED <<publishedId, payloadMatch>>

TamperPayload ==
  /\ payloadMatch' = FALSE
  /\ authorized' = FALSE
  /\ UNCHANGED <<publishedId, promotedId>>

NoPromotionRewrite == ~authorized \/ (promotedId = publishedId /\ payloadMatch)

\* Laws. Each is written from the claim, not from the action that satisfies
\* it, so a fault in an action has a second statement to disagree with.

TamperingIsPermanent ==
  [][(~payloadMatch => ~payloadMatch') /\ (TamperPayload => ~payloadMatch')]_vars
NewCandidateNeedsNewPromotion ==
  [][publishedId' # publishedId => ~authorized']_vars
FaithfulPromotionAuthorizes ==
  [][Promote /\ payloadMatch => authorized' /\ promotedId' = publishedId]_vars

Next ==
  \/ PublishCandidate
  \/ Promote
  \/ RewriteVersion
  \/ TamperPayload

Spec == Init /\ [][Next]_vars

\* Inductive proof for any number of published candidates.

ConstInit == MaxPublish \in Nat

IndInv ==
  /\ publishedId \in Nat
  /\ promotedId \in Nat
  /\ payloadMatch \in BOOLEAN
  /\ authorized \in BOOLEAN
  /\ publishedId <= MaxPublish
  /\ promotedId <= publishedId + 1
  /\ authorized => promotedId = publishedId /\ payloadMatch
====
