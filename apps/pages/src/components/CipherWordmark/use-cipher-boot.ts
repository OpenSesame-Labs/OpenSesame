import { useEffect, useLayoutEffect } from "react";
import { nowMs } from "./use-cipher-paint.js";

type BootArgs = {
  motionOff: boolean;
  animateOnMount: boolean;
  replayProp: boolean;
  startRun: () => void;
  settleRun: () => void;
  resize: () => void;
  paint: (t: number) => void;
  scheduleFrame: () => void;
};

/** Mount / prop-driven start of a decrypt run (or static settle). */
export function useCipherBoot({
  motionOff,
  animateOnMount,
  replayProp,
  startRun,
  settleRun,
  resize,
  paint,
  scheduleFrame,
}: BootArgs): void {
  // Size it before the first paint. A canvas nothing has sized is 300 by 150,
  // and a passive effect runs a frame later: the header grew and shrank again.
  useLayoutEffect(resize, [resize]);
  useEffect(() => {
    if (motionOff) {
      settleRun();
      paint(nowMs());
      return;
    }
    if (animateOnMount || replayProp) startRun();
    else settleRun();
    scheduleFrame();
  }, [
    animateOnMount,
    motionOff,
    paint,
    replayProp,
    scheduleFrame,
    startRun,
    settleRun,
  ]);
}
