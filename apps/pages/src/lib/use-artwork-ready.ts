import { useEffect, useState } from "react";
import { narrowNow } from "./use-narrow.js";

// A reload already has a brand mark. Give the interactive screen a paint
// before rebuilding the decorative glyph atlases and full-size dial masks.
let artworkStarted = false;

function reloading(): boolean {
  const navigation =
    globalThis.performance?.getEntriesByType?.("navigation")[0];
  return (
    navigation !== undefined &&
    "type" in navigation &&
    navigation.type === "reload"
  );
}

export function useArtworkReady(): boolean {
  const [ready, setReady] = useState(
    () => artworkStarted || (!reloading() && !narrowNow()),
  );
  useEffect(() => {
    if (ready) return;
    // An idle callback alone can run before the first keystroke. Leave a
    // short quiet period and restart it while the user is entering a PIN.
    let timer: number;
    let idle: number | undefined;
    function start() {
      artworkStarted = true;
      setReady(true);
    }
    function cancel() {
      window.clearTimeout(timer);
      if (idle !== undefined) window.cancelIdleCallback(idle);
    }
    function schedule() {
      cancel();
      timer = window.setTimeout(() => {
        if (window.requestIdleCallback) {
          idle = window.requestIdleCallback(start, { timeout: 1000 });
        } else start();
      }, 350);
    }
    schedule();
    window.addEventListener("input", schedule);
    return () => {
      cancel();
      window.removeEventListener("input", schedule);
    };
  }, [ready]);
  return ready;
}
