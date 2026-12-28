import { useEffect } from "react";

/**
 * Resume on return or reconnect. Only live views without a push channel need
 * a fallback delay. Start it after completion so slow reads cannot pile up.
 */
export function useVisibleRefresh(
  read: (signal: AbortSignal) => Promise<void> | void,
  {
    initial = true,
    fallbackMs,
    enabled = true,
    allowOffline = false,
  }: {
    initial?: boolean;
    fallbackMs?: number | undefined;
    enabled?: boolean;
    allowOffline?: boolean;
  } = {},
): void {
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number | undefined;
    let running = false;
    const visible = () =>
      document.visibilityState !== "hidden" &&
      (allowOffline || navigator.onLine !== false);
    const pause = () => window.clearTimeout(timer);
    const schedule = () => {
      if (fallbackMs && !signal.aborted && visible())
        timer = window.setTimeout(refresh, fallbackMs);
    };
    async function refresh() {
      pause();
      if (running || signal.aborted || !visible()) return;
      running = true;
      try {
        await read(signal);
      } finally {
        running = false;
        schedule();
      }
    }
    document.addEventListener("visibilitychange", refresh);
    if (!allowOffline) window.addEventListener("online", refresh);
    if (!allowOffline) window.addEventListener("offline", pause);
    if (initial) void refresh();
    else schedule();
    return () => {
      controller.abort();
      pause();
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", pause);
    };
  }, [read, initial, fallbackMs, enabled, allowOffline]);
}
