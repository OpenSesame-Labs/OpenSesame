---------------------------- MODULE ManifestMerge ----------------------------
EXTENDS Naturals
\* store-sync planManifestMerge: tombstoned items are omitted from byPath.

VARIABLES tombstoned, manifestHasPath, mergeAdds, mergeUpdates

vars == <<tombstoned, manifestHasPath, mergeAdds, mergeUpdates>>

Init ==
  /\ tombstoned = FALSE
  /\ manifestHasPath = FALSE
  /\ mergeAdds = FALSE
  /\ mergeUpdates = FALSE

TombstoneItem ==
  /\ tombstoned' = TRUE
  /\ mergeAdds' = FALSE
  /\ mergeUpdates' = FALSE
  /\ UNCHANGED manifestHasPath

\* A trashed path comes back as a new item. It is not patched in place.
ImportManifest ==
  /\ manifestHasPath' = TRUE
  /\ IF tombstoned
     THEN /\ mergeAdds' = TRUE
          /\ mergeUpdates' = FALSE
     ELSE /\ mergeAdds' = FALSE
          /\ mergeUpdates' = TRUE
  /\ UNCHANGED tombstoned

NoReviveTombstone == tombstoned => ~mergeUpdates

\* Laws. Each is written from the claim, not from the action that satisfies
\* it, so a fault in an action has a second statement to disagree with.

NeverAddsAndUpdates == ~(mergeAdds /\ mergeUpdates)
TombstoneIsPermanent ==
  [][(tombstoned => tombstoned') /\ (TombstoneItem => tombstoned')]_vars

\* A plan made before the item was trashed does not survive the trashing.
TombstoneVoidsThePlan ==
  [][TombstoneItem => ~mergeAdds' /\ ~mergeUpdates']_vars

\* An imported path is never dropped: it is new exactly when it was trashed.
ImportIsNeverLost ==
  [][ImportManifest =>
       manifestHasPath' /\ (IF tombstoned THEN mergeAdds' ELSE mergeUpdates')]_vars

Spec == Init /\ [][TombstoneItem \/ ImportManifest]_vars

====