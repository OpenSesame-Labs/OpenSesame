---------------------------- MODULE ControlPlaneSession ----------------------------
EXTENDS Naturals
\* resolveProvisionalSession rejects revoked and expired leases.

VARIABLES revoked, expired, resolves

vars == <<revoked, expired, resolves>>

Init ==
  /\ revoked = FALSE
  /\ expired = FALSE
  /\ resolves = FALSE

Revoke ==
  /\ revoked' = TRUE
  /\ resolves' = FALSE
  /\ UNCHANGED expired

Expire ==
  /\ expired' = TRUE
  /\ resolves' = FALSE
  /\ UNCHANGED revoked

Authenticate ==
  /\ IF revoked \/ expired
     THEN resolves' = FALSE
     ELSE resolves' = TRUE
  /\ UNCHANGED <<revoked, expired>>

NoZombieSession == (revoked \/ expired) => ~resolves

\* Laws. Each is written from the claim, not from the action that satisfies
\* it, so a fault in an action has a second statement to disagree with.

InvalidationIsPermanent ==
  [][(revoked => revoked') /\ (expired => expired')]_vars
RevokeRevokes == [][Revoke => revoked']_vars
ExpireExpires == [][Expire => expired']_vars

\* Refusing everyone would satisfy NoZombieSession. A live session resolves.
LiveSessionResolves ==
  [](~revoked /\ ~expired => ENABLED (Authenticate /\ resolves'))

Spec == Init /\ [][Revoke \/ Expire \/ Authenticate]_vars

====