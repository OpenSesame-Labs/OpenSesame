import { useEffect, useRef, useState } from "react";
import { DeleteVaultSheet } from "../../components/DeleteVaultSheet.js";
import { IconTrash, IconX } from "../../components/Icons.js";
import { landFocus } from "../../lib/focus.js";

/**
 * "Forgotten how to unlock?", answered in the order that helps: the recovery key
 * first, where this vault has one, because it opens the vault; only then
 * deleting, which does not. Every road is words, since whoever is here is
 * already stuck. Closed, it is the question itself.
 *
 * The delete key never deletes: it opens the same confirmation sheet every
 * delete road shares, in its locked form — no count (the vault is sealed
 * and is never read to count it), no export (not possible while locked),
 * and the sheet's close key as the way back, so a locked-out person is
 * never one stray press from losing the vault or trapped into deleting it.
 */
export function ResetVault({
  open,
  onOpen,
  onUseRecovery,
  onDelete,
  onKeep,
}: {
  open: boolean;
  onOpen: () => void;
  /** Absent when this vault has no recovery key to type. */
  onUseRecovery?: () => void;
  onDelete: () => void;
  onKeep: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const answerRef = useRef<HTMLDivElement | null>(null);
  const questionRef = useRef<HTMLButtonElement | null>(null);
  const wasOpen = useRef(open);
  // The pressed link is replaced by its answer, so the keyboard goes there,
  // and back to the question when nothing was chosen.
  useEffect(() => {
    if (wasOpen.current === open) return;
    wasOpen.current = open;
    if (open) landFocus(answerRef.current?.querySelector("button") ?? null);
    else if (document.activeElement === document.body)
      landFocus(questionRef.current);
  }, [open]);
  if (!open) {
    return (
      <button
        ref={questionRef}
        type="button"
        className="unlock__switch"
        onClick={onOpen}
      >
        Forgotten how to unlock?
      </button>
    );
  }
  return (
    <div className="unlock__danger" ref={answerRef}>
      {onUseRecovery ? (
        <>
          <p>
            Use the recovery key you saved when you created this vault. Then
            choose a new password in Settings.
          </p>
          <button
            type="button"
            className="unlock__switch"
            onClick={onUseRecovery}
          >
            Use my recovery key
          </button>
        </>
      ) : null}
      <p>
        We can’t reset this for you.{" "}
        {onUseRecovery
          ? "Without your password or recovery key, nobody can open this vault."
          : "If you have a backup, keep it safe."}{" "}
        You can delete the vault from this browser and start again.
      </p>
      <button
        type="button"
        className="icon-btn"
        onClick={() => setConfirming(true)}
        aria-label="Delete this vault"
        title="Delete this vault"
      >
        <IconTrash size={17} />
      </button>
      <button
        type="button"
        className="icon-btn"
        onClick={onKeep}
        aria-label="Keep it"
        title="Keep it"
      >
        <IconX size={17} />
      </button>
      {confirming ? (
        <DeleteVaultSheet
          label="This vault"
          busy={false}
          locked
          onDelete={() => {
            setConfirming(false);
            onDelete();
          }}
          onClose={() => setConfirming(false)}
        />
      ) : null}
    </div>
  );
}
