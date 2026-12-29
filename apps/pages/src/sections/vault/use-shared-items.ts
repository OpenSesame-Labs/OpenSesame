import { subscribeIdentitySession } from "@opensesame/app-core/lib/identity.js";
import { currentActorPrincipalId } from "@opensesame/app-core/lib/local-actor.js";
import { readLocalDirectory } from "@opensesame/app-core/lib/local-directory.js";
import { ALL_USERS_GROUP_ID } from "@opensesame/app-core/lib/local-groups.js";
import { subscribeLocalIamChanges } from "@opensesame/app-core/lib/local-iam-events.js";
import {
  type LocalShare,
  listLocalShares,
} from "@opensesame/app-core/lib/local-share-grants.js";
import type { VaultItem } from "@opensesame/vault-core";
import { useEffect, useState } from "react";

/** Test seams: the vault does not have to reach sealed storage to draw a row. */
export const sharedItemsSeams = {
  list: listLocalShares,
  actor: currentActorPrincipalId,
  directory: readLocalDirectory,
  subscribe: subscribeLocalIamChanges,
  subscribeIdentity: subscribeIdentitySession,
};

export type SharedBy = {
  id: string;
  name: string;
};

export type SharedItemMark = {
  /** Distinct recipients other than the current actor. */
  outgoing: number;
  /** People who shared this item with the actor, or with All users. */
  incoming: readonly SharedBy[];
};

export type SharedItemMarks = ReadonlyMap<string, SharedItemMark>;

type MutableMark = {
  outgoing: Set<string>;
  incoming: Map<string, string>;
};

function markOf(
  marks: Map<string, MutableMark>,
  resourceId: string,
): MutableMark {
  const existing = marks.get(resourceId);
  if (existing) return existing;
  const next = {
    outgoing: new Set<string>(),
    incoming: new Map<string, string>(),
  };
  marks.set(resourceId, next);
  return next;
}

function sharedWithActor(share: LocalShare, actorId: string | null): boolean {
  return (
    actorId !== null &&
    (share.principalId === actorId || share.principalId === ALL_USERS_GROUP_ID)
  );
}

export function targetIds(
  tomb: string,
  share: LocalShare,
  items: readonly VaultItem[],
): readonly string[] {
  if (share.resourceKind === "item") return [share.resourceId];
  if (share.resourceKind === "folder")
    return items
      .filter((item) => item.folderId === share.resourceId)
      .map((item) => item.id);
  if (share.resourceKind === "vault")
    return share.resourceId === tomb ? items.map((item) => item.id) : [];
  return [];
}

function markShare(
  tomb: string,
  marks: Map<string, MutableMark>,
  share: LocalShare,
  items: readonly VaultItem[],
  actorId: string | null,
  names: ReadonlyMap<string, string>,
): void {
  for (const id of targetIds(tomb, share, items))
    markItem(marks, id, share, actorId, names);
}

function markItem(
  marks: Map<string, MutableMark>,
  resourceId: string,
  share: LocalShare,
  actorId: string | null,
  names: ReadonlyMap<string, string>,
): void {
  const mark = markOf(marks, resourceId);
  if (share.principalId !== actorId) mark.outgoing.add(share.principalId);
  if (share.issuedBy !== actorId && sharedWithActor(share, actorId)) {
    const id = share.issuedBy ?? "";
    mark.incoming.set(
      id,
      share.issuedBy
        ? (names.get(share.issuedBy) ?? "Unknown grantor")
        : "Unknown grantor",
    );
  }
}

function finishMarks(marks: Map<string, MutableMark>): SharedItemMarks {
  return new Map(
    [...marks].map(([id, mark]) => [
      id,
      {
        outgoing: mark.outgoing.size,
        incoming: [...mark.incoming].map(([issuerId, name]) => ({
          id: issuerId,
          name,
        })),
      } satisfies SharedItemMark,
    ]),
  );
}

/**
 * How each item is shared, from this actor's point of view.
 *
 * A person's own grant and a grant they received are different facts. The
 * share ledger records both, plus the issuer where one was present, so the
 * vault can show "Shared by Ada" instead of only counting identities.
 */
const EMPTY_ITEMS: readonly VaultItem[] = [];
const EMPTY_MARKS: SharedItemMarks = new Map();

export function useSharedItems(
  tomb: string,
  items = EMPTY_ITEMS,
): SharedItemMarks {
  return useItemSharing(tomb, items).marks;
}

export type SharingState = {
  tomb: string;
  items: readonly VaultItem[];
  marks: SharedItemMarks;
  grants: readonly LocalShare[];
  names: ReadonlyMap<string, string>;
  actorId: string | null;
};

export function useItemSharing(tomb: string, items: readonly VaultItem[]) {
  const [state, setState] = useState<SharingState | null>();
  useEffect(() => {
    if (!tomb) {
      setState(undefined);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let live = true;
    let generation = 0;
    const load = () => {
      const request = ++generation;
      void Promise.all([
        sharedItemsSeams.list(tomb),
        sharedItemsSeams.actor(tomb),
        sharedItemsSeams.directory(tomb).catch(() => null),
      ])
        .then(([shares, actorId, directory]) => {
          if (!live || request !== generation) return;
          const names = new Map(
            (directory?.entries ?? []).map((entry) => [entry.id, entry.name]),
          );
          const marks = new Map<string, MutableMark>();
          for (const share of shares)
            markShare(tomb, marks, share, items, actorId, names);
          setState({
            tomb,
            items,
            marks: finishMarks(marks),
            grants: shares,
            names,
            actorId,
          });
          clearTimeout(timer);
          if (shares.length) {
            const expiry = Math.min(...shares.map((share) => share.expiresAt));
            timer = setTimeout(
              load,
              Math.min(2147483647, Math.max(1, expiry - Date.now())),
            );
          }
        })
        .catch(() => {
          if (!live || request !== generation) return;
          setState(null);
        });
    };
    const stop = sharedItemsSeams.subscribe(load);
    const stopIdentity = sharedItemsSeams.subscribeIdentity(load);
    load();
    return () => {
      live = false;
      clearTimeout(timer);
      stop();
      stopIdentity();
    };
  }, [items, tomb]);

  const current =
    state && (state.tomb !== tomb || state.items !== items) ? undefined : state;
  return { marks: current?.marks ?? EMPTY_MARKS, state: current };
}
