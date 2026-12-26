import { normalizeInviteCode } from "@opensesame/app-core/lib/join/invite.js";
import {
  type LiveLink,
  parseLiveLink,
} from "@opensesame/app-core/lib/live/link.js";
import { cleanText } from "@opensesame/app-core/lib/live/messages.js";
import { linkRoutes } from "@opensesame/app-core/lib/live/routes.js";
import { readLocalDirectory } from "@opensesame/app-core/lib/local-directory.js";
import { useEffect, useRef, useState } from "react";
import { joinDraft } from "./live-hooks.js";
import {
  MISSING_OWNER,
  adoptStoredRecoveryDebt,
  foreignRecoveryLatch,
  holdMissingOwner,
  recoveryOwed,
  watchRecoveryDebtReleased,
} from "./live-join-recovery-debt.js";

export type VaultStatus = "empty" | "locked" | "unlocked";

/**
 * What the joiner typed. A passkey seals the vault, so these fields have no
 * password and no confirmation.
 */
export type AskFields = {
  pasted: string;
  code: string;
  name: string;
  note: string;
  peerTrust: string;
  useRoutes: boolean;
};

/** True when this tomb has a person who is an organization owner. */
function directoryHasOwner(directory: {
  entries: readonly { id: string; kind: string }[];
  memberships: readonly { principalId: string; role: string }[];
}): boolean {
  return directory.entries.some(
    (entry) =>
      entry.kind === "person" &&
      directory.memberships.some(
        (row) => row.principalId === entry.id && row.role === "owner",
      ),
  );
}

/**
 * `owned` is false both when the directory has no owner and when the read
 * throws. Callers that would drop an offer failure need `readFailed`.
 */
export async function readDirectoryOwner(tomb: string): Promise<{
  owned: boolean;
  readFailed: boolean;
}> {
  try {
    return {
      owned: directoryHasOwner(await readLocalDirectory(tomb)),
      readFailed: false,
    };
  } catch {
    return { owned: false, readFailed: true };
  }
}

export async function directoryOwner(tomb: string): Promise<boolean> {
  return (await readDirectoryOwner(tomb)).owned;
}

/** Why the joiner's own vault cannot be made yet; null when it can. */
function deviceSealProblem(
  vaultStatus: VaultStatus,
  passkeyOk: boolean,
): string | null {
  if (vaultStatus === "unlocked") return null;
  if (!passkeyOk) return "This browser cannot create a passkey vault.";
  return "Create your vault with a passkey before joining.";
}

export function askReadiness(
  held: LiveLink | null,
  fields: AskFields,
  vaultStatus: VaultStatus,
  passkeyOk: boolean,
) {
  const candidate = held ?? parseLiveLink(fields.pasted);
  const routes = candidate ? linkRoutes(candidate) : null;
  const link = routes ? candidate : null;
  const needsCode = link?.admission === "invite";
  const normalized = needsCode ? normalizeInviteCode(fields.code) : null;
  const cleanedName = cleanText(fields.name);
  const sealProblem = deviceSealProblem(vaultStatus, passkeyOk);
  const ready =
    link !== null &&
    cleanedName.length > 0 &&
    (!needsCode || normalized !== null) &&
    sealProblem === null;
  return {
    link,
    routes,
    needsCode,
    normalized,
    cleanedName,
    sealProblem,
    ready,
  };
}

/**
 * The directory proof that gates Join on an open vault: an owner lifts the
 * missing-owner hold, a directory read that throws holds it, and a recovery
 * debt stored for this tomb is copied back onto the latch before either is
 * trusted. Re-derived on every open tomb, including the first paint after a
 * reload dropped the in-memory copy.
 */
export function useOwnerProof(
  activeTomb: string,
  vaultStatus: VaultStatus,
  sealGeneration: number,
  setSealBlocked: (next: boolean) => void,
  noteFailure: (words: string) => void,
) {
  const [ownerProof, setOwnerProof] = useState<{
    tomb: string;
    ok: boolean;
    generation: number;
  } | null>(null);
  const writeFailure = useRef(noteFailure);
  writeFailure.current = noteFailure;
  // The sheet can settle while this form is mounted. Storage is already
  // clear; this is the React copy of that release.
  useEffect(
    () =>
      watchRecoveryDebtReleased(() => {
        setSealBlocked(false);
        writeFailure.current("");
      }),
    [setSealBlocked],
  );
  if (vaultStatus !== "unlocked" && ownerProof !== null) setOwnerProof(null);
  // Re-derive the latch on every open tomb, including the first paint after
  // a reload that dropped the in-memory copy. Join stays disabled until
  // this read settles. An ownerless or unreadable directory sets the latch.
  // An owner clears the missing-owner hold and a latch that has no failure
  // text. Before that, a recovery debt stored for this tomb is copied back
  // onto the latch: the offer still has to run (offerRecoveryKey threw, or
  // the seal left a real error on purpose). That debt stays up, words and
  // all, until a later seal offers the key or the sheet is settled. An
  // empty failure is not that offer. sealGeneration bumps when a seal
  // finishes so the same tomb is read again.
  useEffect(() => {
    if (vaultStatus !== "unlocked") return;
    const tomb = activeTomb;
    const generation = sealGeneration;
    let live = true;
    const note = (words: string) => {
      writeFailure.current(words);
    };
    const proof = (ok: boolean) => {
      setOwnerProof((current) =>
        current?.tomb === tomb &&
        current.ok === ok &&
        current.generation === generation
          ? current
          : { tomb, ok, generation },
      );
    };
    void readLocalDirectory(tomb).then(
      (directory) => {
        if (!live) return;
        const owned = directoryHasOwner(directory);
        if (owned) {
          // The directory can already name an owner while the recovery
          // sheet has not been offered. A reload drops the in-memory latch,
          // so the debt has to come back from this tomb's session storage
          // before the check below. Dropping the latch here would open
          // Join and skip that sheet. Only a real offer or seal error is
          // that sheet. A missing-owner sentence, or no words at all, is
          // not a recovery debt. Another tomb's sentence is not either:
          // the debt is stored under the tomb it was owed for.
          adoptStoredRecoveryDebt(tomb, note, setSealBlocked);
          if (!recoveryOwed(tomb)) {
            const foreign = foreignRecoveryLatch(tomb);
            setSealBlocked(false);
            if (foreign || joinDraft.failed === MISSING_OWNER) {
              note("");
            }
            if (foreign || joinDraft.recoveryTomb === tomb) {
              joinDraft.recoveryTomb = "";
            }
          } else if (joinDraft.recoveryTomb.length === 0) {
            joinDraft.recoveryTomb = tomb;
          }
        } else {
          holdMissingOwner(tomb, note, setSealBlocked);
        }
        proof(owned);
      },
      () => {
        if (!live) return;
        holdMissingOwner(tomb, note, setSealBlocked);
        proof(false);
      },
    );
    return () => {
      live = false;
    };
  }, [activeTomb, sealGeneration, setSealBlocked, vaultStatus]);
  return ownerProof;
}
