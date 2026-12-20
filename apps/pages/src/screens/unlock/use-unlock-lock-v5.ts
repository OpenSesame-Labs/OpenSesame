import type { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { useRef } from "react";
import type { WordmarkHandle } from "../../components/Wordmark.js";

type VaultStatus = ReturnType<typeof vaultStore.getSnapshot>["status"];

/** Pane/card/notes refs and ceremony token for CipherDial + VaultDoors. */
export function useUnlockLockV5(status: VaultStatus) {
  const paneRef = useRef<HTMLDivElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const notesRef = useRef<HTMLElement | null>(null);
  const wordmarkRef = useRef<WordmarkHandle | null>(null);
  // VaultApp keeps this gate mounted only for an armed, successful unlock.
  // A guest switch can remount the form, so the submit callback alone cannot
  // reliably start the animation.
  const vaultUnlocked = status === "unlocked";
  return {
    stage: {
      paneRef,
      cardRef,
      notesRef,
      wordmarkRef,
      ceremonyToken: vaultUnlocked ? 1 : 0,
      vaultUnlocked,
    },
  };
}
