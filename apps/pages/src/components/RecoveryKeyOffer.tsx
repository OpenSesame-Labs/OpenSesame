/**
 * "Save your recovery key", once, right after a vault is made (ADR 0232).
 *
 * The key is added to the vault before it is shown, so whatever is copied off
 * this screen opens the vault, even when the page is closed without an answer.
 * "Remind me later" takes it out again, says so first, and the vault-opened
 * recommendation asks another day. Escape is not an answer: it does nothing.
 */

import {
  recoveryKeyOffered,
  settleRecoveryOffer,
  subscribeRecoveryOffer,
} from "@opensesame/app-core/lib/vault/pending-import.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { isFunction } from "@opensesame/os-domain";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { saveTextFile } from "../lib/file-system.js";
import { useModalFocus } from "../lib/modal-focus.js";
import { useVaultStore } from "../lib/vault/hooks.js";
import {
  gateIsPresent,
  subscribeGatePresence,
} from "../tutorial/gate-presence.js";
import { BackupSetup } from "./BackupFile.js";
import { FailureNotice } from "./FailureNotice.js";
import { IconShield } from "./Icons.js";
import "../screens/door.css";

export const recoveryKeyOfferDependencies = {
  saveFile: (text: string) =>
    saveTextFile(
      "opensesame-recovery-key.txt",
      text,
      "text/plain",
      "Recovery key",
    ),
  /** Named in the sealed preferences until the person answers for it. */
  noteUnanswered: (unansweredRecoveryKey: string | undefined): void => {
    // Only a reminder rides on it: the key itself is already in the vault.
    vaultStore.commitPrefs({ unansweredRecoveryKey }).catch(() => {});
  },
  canPrint: (): boolean => isFunction(window.print),
  print: (): void => window.print(),
};

/** What the downloaded file says: the key, and what it is for. */
export function recoveryKeyFile(secret: string): string {
  return [
    "OpenSesame recovery key",
    "",
    secret,
    "",
    "If you ever can't unlock your vault, choose Recovery key on the unlock",
    "screen and type this key. Anyone who has it can open your vault.",
    "",
  ].join("\n");
}

type MadeKey = Readonly<{ secret: string; protectorId: string | null }>;

const NOT_MADE =
  "A recovery key could not be made just now. You can add one later in Settings, under Security.";
const NOT_REMOVED =
  "That key could not be cancelled, so it still opens your vault. You can remove it in Settings, under Security.";

function useRecoveryKey() {
  const { protection } = useVaultStore();
  const [made, setMade] = useState<MadeKey | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const making = useRef<Promise<MadeKey | null> | null>(null);

  async function make(): Promise<MadeKey | null> {
    try {
      const before = new Set(ids());
      const { operationId, recoverySecret } =
        await protection.enrollCandidate("recovery-key");
      if (!recoverySecret) throw new Error(NOT_MADE);
      await protection.commitEnrollment(operationId);
      const protectorId = ids().find((id) => !before.has(id)) ?? null;
      const key = { secret: recoverySecret, protectorId };
      recoveryKeyOfferDependencies.noteUnanswered(protectorId ?? undefined);
      setMade(key);
      return key;
    } catch {
      setProblem(NOT_MADE);
      return null;
    }
  }
  const ids = () => protection.listProtectors().map((one) => one.protectorId);

  // biome-ignore lint/correctness/useExhaustiveDependencies: one key per offer
  useEffect(() => {
    making.current ??= make();
  }, []);

  /** Take the key back out. False when it is still in the vault. */
  async function discard(): Promise<boolean> {
    const key = await making.current;
    if (!key) return true;
    try {
      if (!key.protectorId) throw new Error(NOT_REMOVED);
      await protection.removeProtector(key.protectorId);
      recoveryKeyOfferDependencies.noteUnanswered(undefined);
      return true;
    } catch {
      setProblem(NOT_REMOVED);
      return false;
    }
  }

  return { secret: made?.secret ?? null, problem, discard };
}

/** The key in groups of four, or the empty frame while one is being made. */
function KeyOnScreen({
  secret,
  waiting,
}: {
  secret: string | null;
  waiting: boolean;
}) {
  const groups = secret?.split("-") ?? [];
  return (
    <output
      className="recovery-offer__key"
      aria-label="Recovery key"
      aria-busy={waiting}
    >
      {groups.map((group) => (
        <span key={group}>{group}</span>
      ))}
    </output>
  );
}

function KeepWays({ secret }: { secret: string | null }) {
  const { canPrint, print, saveFile } = recoveryKeyOfferDependencies;
  return (
    <div className="recovery-offer__ways">
      {canPrint() ? (
        <button
          type="button"
          className="btn choice"
          disabled={secret === null}
          onClick={print}
        >
          Print
        </button>
      ) : null}
      <button
        type="button"
        className="btn choice"
        disabled={secret === null}
        onClick={() => {
          if (secret) void saveFile(recoveryKeyFile(secret));
        }}
      >
        Download
      </button>
    </div>
  );
}

// Keep pending imports and recommendations on hold through both choices.
function FirstVaultSheets() {
  const [answered, setAnswered] = useState(false);
  return answered ? (
    <BackupSetup done={settleRecoveryOffer} />
  ) : (
    <RecoveryKeySheet next={() => setAnswered(true)} />
  );
}

function RecoveryKeySheet({ next }: { next: () => void }) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const { secret, problem, discard } = useRecoveryKey();
  const [busy, setBusy] = useState(false);
  useModalFocus(true, sheetRef, titleRef, () => {});

  async function later(): Promise<void> {
    if (busy) return;
    setBusy(true);
    const gone = await discard();
    setBusy(false);
    if (gone) next();
  }

  return (
    <div className="sheet-layer">
      <div className="scrim" aria-hidden="true" />
      <div
        ref={sheetRef}
        className="sheet"
        role="dialog"
        aria-labelledby="recovery-offer-title"
        aria-modal="true"
      >
        <div className="sheet__head">
          <span className="sheet__mark" aria-hidden="true">
            <IconShield size={20} />
          </span>
          <div className="sheet__grow">
            <h2 id="recovery-offer-title" ref={titleRef} tabIndex={-1}>
              Save your recovery key
            </h2>
          </div>
        </div>
        <div className="sheet__body recovery-offer">
          <p>
            If you ever can’t unlock your OpenSesame vault, this key opens it.
            Print it or write it down, and keep it somewhere safe.
          </p>
          <KeyOnScreen
            secret={secret}
            waiting={secret === null && problem === null}
          />
          {problem ? (
            <p className="recovery-offer__said" aria-live="polite">
              {problem}
            </p>
          ) : null}
          <KeepWays secret={secret} />
          <button
            type="button"
            className="plain-key"
            disabled={busy || (secret === null && problem === null)}
            onClick={() => {
              recoveryKeyOfferDependencies.noteUnanswered(undefined);
              next();
            }}
          >
            {secret === null && problem !== null ? "Go on" : "I’ve saved it"}
          </button>
          <button
            type="button"
            className="unlock__switch recovery-offer__later"
            aria-describedby="recovery-offer-later"
            disabled={busy}
            onClick={() => void later()}
          >
            Remind me later
          </button>
          <p id="recovery-offer-later" className="recovery-offer__fate">
            If you choose “Remind me later”, this key stops working.
          </p>
          <FailureNotice
            id="recovery-offer"
            title="Recovery key"
            message={problem}
          />
        </div>
      </div>
    </div>
  );
}

/** Drawn by the shell; it waits for the unlock reveal to clear the screen. */
export function RecoveryKeyOffer() {
  const offered = useSyncExternalStore(
    subscribeRecoveryOffer,
    recoveryKeyOffered,
    () => false,
  );
  const gated = useSyncExternalStore(
    subscribeGatePresence,
    gateIsPresent,
    () => true,
  );
  return offered && !gated ? <FirstVaultSheets /> : null;
}
