import {
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  T_CLICK_MS,
  T_OPEN_MS,
} from "../../components/CipherDial/constants.js";
import {
  CipherDial,
  type CipherDialPhase,
} from "../../components/CipherDial/index.js";
import { VaultDoors } from "../../components/VaultDoors/index.js";
import {
  injectedNowMs,
  prefersReducedMotion,
} from "../../lib/injected-clock.js";
import { unlockCeremonyStore } from "../../lib/unlock-ceremony-store.js";
import { useNarrow } from "../../lib/use-narrow.js";
import "../../components/VaultDoors/vault-doors.css";

const nowMs = injectedNowMs;

export type UnlockLockV5Props = {
  paneRef: RefObject<HTMLDivElement | null>;
  cardRef: RefObject<HTMLDivElement | null>;
  notesRef: RefObject<HTMLElement | null>;
  /** Set when a vault unlock succeeded and the ceremony should run. */
  ceremonyToken: number;
  vaultUnlocked: boolean;
};

export function UnlockLockV5({
  paneRef,
  cardRef,
  notesRef,
  ceremonyToken,
  vaultUnlocked,
}: UnlockLockV5Props) {
  const narrow = useNarrow();
  const [phase, setPhase] = useState<CipherDialPhase>("idle");
  const [alignStartMs, setAlignStartMs] = useState<number | null>(null);
  const [openStartMs, setOpenStartMs] = useState<number | null>(null);
  const [lit, setLit] = useState(0);
  const [doorsActive, setDoorsActive] = useState(false);
  const [splitX, setSplitX] = useState(0);
  const lastToken = useRef(0);

  const finishCeremony = useCallback(() => {
    setPhase("idle");
    setAlignStartMs(null);
    setOpenStartMs(null);
    setLit(0);
    setDoorsActive(false);
    unlockCeremonyStore.end();
  }, []);

  useEffect(() => {
    // A lock during the reveal must cancel it and re-arm the next unlock.
    if (!vaultUnlocked) {
      if (lastToken.current !== 0) {
        lastToken.current = 0;
        finishCeremony();
      }
      return;
    }
    if (ceremonyToken === 0) return;
    if (lastToken.current === ceremonyToken) return;
    lastToken.current = ceremonyToken;
    // On phones hand off to the real shell as soon as the vault opens.
    const reduce = narrow || prefersReducedMotion();
    if (reduce) {
      finishCeremony();
      return;
    }
    setPhase("align");
    const t0 = nowMs();
    setAlignStartMs(t0);
  }, [ceremonyToken, vaultUnlocked, finishCeremony, narrow]);

  useEffect(() => {
    if (phase !== "align" || alignStartMs === null) return;
    let frame = 0;
    const loop = () => {
      const e = nowMs() - alignStartMs;
      const nextLit = e < T_CLICK_MS ? 0 : Math.min(1, (e - T_CLICK_MS) / 60);
      setLit(nextLit);
      if (e >= T_OPEN_MS) {
        setPhase("open");
        setOpenStartMs(nowMs());
        setDoorsActive(true);
        return;
      }
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [alignStartMs, phase]);

  return (
    <>
      <CipherDial
        paneRef={paneRef}
        cardRef={cardRef}
        notesRef={notesRef}
        reducedMotion={narrow || undefined}
        phase={phase}
        alignStartMs={alignStartMs}
        lit={lit}
        onSplitX={setSplitX}
      />
      <VaultDoors
        active={vaultUnlocked && doorsActive}
        openStartMs={openStartMs}
        splitX={splitX}
        paneRef={paneRef}
        onComplete={finishCeremony}
      />
    </>
  );
}
