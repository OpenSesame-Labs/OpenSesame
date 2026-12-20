import { type RefObject, useEffect, useLayoutEffect, useState } from "react";
import {
  injectedNowMs,
  prefersReducedMotion,
} from "../../lib/injected-clock.js";
import { T_END_MS, T_OPEN_MS } from "../CipherDial/constants.js";
import { doorEase } from "../CipherDial/easing.js";
import "./vault-doors.css";

export type VaultDoorsProps = {
  active: boolean;
  openStartMs: number | null;
  splitX: number;
  paneRef: RefObject<HTMLElement | null>;
  reducedMotion?: boolean;
  onComplete: () => void;
};

const nowMs = injectedNowMs;

export function VaultDoors({
  active,
  openStartMs,
  splitX,
  paneRef,
  reducedMotion,
  onComplete,
}: VaultDoorsProps) {
  const [progress, setProgress] = useState(0);
  const reduce = reducedMotion ?? prefersReducedMotion();

  useEffect(() => {
    if (!active) {
      setProgress(0);
      return;
    }
    if (reduce) {
      setProgress(1);
      const id = window.setTimeout(onComplete, 180);
      return () => clearTimeout(id);
    }
    if (openStartMs === null) return;
    let frame = 0;
    const tick = () => {
      const u = Math.min(
        1,
        Math.max(0, (nowMs() - openStartMs) / (T_END_MS - T_OPEN_MS)),
      );
      setProgress(doorEase(u));
      if (u >= 1) {
        onComplete();
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [active, onComplete, openStartMs, reduce]);

  useDoorVars(paneRef, active, splitX, progress);

  if (!active) return null;

  if (reduce) {
    return <div className="vault-doors vault-doors--fade" aria-hidden="true" />;
  }

  return (
    <>
      <div
        className="vault-doors__panel vault-doors__panel--left"
        style={{
          inlineSize: `${splitX}px`,
          transform: `translate3d(${-progress * 100}%, 0, 0)`,
        }}
        aria-hidden="true"
      />
      <div
        className="vault-doors__panel vault-doors__panel--right"
        style={{
          insetInlineStart: `${splitX}px`,
          transform: `translate3d(${progress * 100}%, 0, 0)`,
        }}
        aria-hidden="true"
      />
      <div
        className="vault-doors__seam vault-doors__seam--left"
        style={{
          left: `${splitX * (1 - progress) - 1}px`,
          opacity: 0.55 * (1 - progress * 0.6),
        }}
        aria-hidden="true"
      />
      <div
        className="vault-doors__seam vault-doors__seam--right"
        style={{
          left: `calc(${splitX * (1 - progress)}px + ${progress * 100}%)`,
          opacity: 0.55 * (1 - progress * 0.6),
        }}
        aria-hidden="true"
      />
    </>
  );
}

/** Mirror the door geometry onto the unlock pane as CSS variables. */
function useDoorVars(
  paneRef: RefObject<HTMLElement | null>,
  active: boolean,
  splitX: number,
  progress: number,
): void {
  // Keep the panels, wordmark and plate on the same painted frame.
  // Attach the shell once, without tearing it down on every animation tick.
  useLayoutEffect(() => {
    if (!active) return;
    const shell = paneRef.current?.closest(".unlock");
    if (!(shell instanceof HTMLElement)) return;
    shell.classList.add("unlock--doors");
    return () => {
      shell.classList.remove("unlock--doors");
      shell.style.removeProperty("--unlock-door-shift");
      shell.style.removeProperty("--unlock-door-split");
      shell.style.removeProperty("--unlock-door-progress");
    };
  }, [active, paneRef]);

  useLayoutEffect(() => {
    if (!active) return;
    const shell = paneRef.current?.closest(".unlock");
    if (!(shell instanceof HTMLElement)) return;
    shell.style.setProperty("--unlock-door-split", `${splitX}px`);
    shell.style.setProperty("--unlock-door-shift", `${progress * 102}%`);
    shell.style.setProperty("--unlock-door-progress", `${progress}`);
  }, [active, paneRef, progress, splitX]);
}
