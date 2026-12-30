/** No registration until a relay is configured and the loader approves the lease. */
import { TELEMETRY_COLLECTOR_PURPOSE } from "@opensesame/app-core/lib/capabilities/catalog-optional-services.js";
import type {
  ApprovedCapabilityContext,
  CapabilityRuntime,
} from "@opensesame/app-core/lib/capabilities/runtime-contract.js";
import {
  reportingChoice,
  sharingTimelines,
  telemetryRelay,
  watchTimelineSharing,
} from "../../host/telemetry-relay.js";
import { createActivation } from "../activation.js";

export const CAPABILITY = "telemetry.external";
type Action =
  | "start"
  | "navigate"
  | "click"
  | "error"
  | "rejection"
  | "hidden"
  | "visible"
  | "slow";

function screenCategory() {
  const base = import.meta.env.BASE_URL.replace(/\/$/, "");
  const path = location.pathname.slice(base.length);
  if (path === "/vault") return "vault";
  if (path.startsWith("/vault/")) return "item";
  if (/^\/settings(?:\/|$)/.test(path)) return "settings";
  return "other";
}

function domReady(start: number) {
  const navigation = performance.getEntriesByType?.("navigation")[0];
  const loaded =
    navigation && "domContentLoadedEventEnd" in navigation
      ? Number(navigation.domContentLoadedEventEnd)
      : 0;
  return Math.min(60000, Math.round((loaded || start) / 100) * 100);
}

function monitor(
  ctx: ApprovedCapabilityContext,
  origin: string,
  signal: AbortSignal,
) {
  if (signal.aborted) return;
  const { mode, store } = reportingChoice();
  const replay = mode === "Session replay";
  let session = crypto.randomUUID();
  let start = performance.now();
  let screen = replay ? screenCategory() : "other";
  let sequence = 0;
  let pending = 0;
  const lastSent = new Map<Action, number>();
  const ready = mode === "Errors only" ? 0 : domReady(start);

  function send(action: Action) {
    const now = performance.now();
    if (signal.aborted || !sharingTimelines()) return;
    if (!navigator.onLine || pending >= 6) return;
    if (now - start >= 30 * 60_000 || sequence >= 500) {
      session = crypto.randomUUID();
      start = now;
      sequence = 0;
    }
    // Bound repeated errors without losing a different action immediately after navigation.
    if (now - (lastSent.get(action) ?? -Infinity) < 200) return;
    lastSent.set(action, now);
    const event = {
      session: replay ? session : crypto.randomUUID(),
      sequence: replay ? sequence++ : 0,
      action,
      screen,
      elapsed: replay ? Math.floor((now - start) / 100) * 100 : 0,
      ready: action === "start" ? ready : undefined,
    };
    pending++;
    void ctx.egress
      .fetch(
        `${origin}/events`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "omit",
          referrerPolicy: "no-referrer",
          cache: "no-store",
          body: JSON.stringify(
            store === "relay"
              ? event
              : { store, [replay ? "event" : "report"]: event },
          ),
          signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
        },
        {
          capability: CAPABILITY,
          purpose: TELEMETRY_COLLECTOR_PURPOSE,
        },
      )
      .catch(() => undefined)
      .finally(() => {
        pending--;
      });
  }

  function emit(action?: Action) {
    if (!replay) {
      if (action) send(action);
      return;
    }
    const next = screenCategory();
    if (screen !== next) {
      screen = next;
      send("navigate");
    }
    if (action) send(action);
  }
  window.addEventListener("error", () => emit("error"), { signal });
  window.addEventListener("unhandledrejection", () => emit("rejection"), {
    signal,
  });
  if (mode === "Errors only") return;
  send("start");
  if (replay) {
    const timer = window.setInterval(emit, 500);
    signal.addEventListener("abort", () => window.clearInterval(timer), {
      once: true,
    });
    window.addEventListener("click", () => emit("click"), {
      capture: true,
      signal,
    });

    document.addEventListener(
      "visibilitychange",
      () => emit(document.hidden ? "hidden" : "visible"),
      { signal },
    );
  }
  observeSlowTasks(signal, emit);
}

function observeSlowTasks(signal: AbortSignal, emit: (action: Action) => void) {
  if (
    globalThis.PerformanceObserver?.supportedEntryTypes?.includes("longtask")
  ) {
    const observer = new PerformanceObserver((list) => {
      if (list.getEntries().some((entry) => entry.duration >= 200))
        emit("slow");
    });
    observer.observe({ type: "longtask" });
    signal.addEventListener("abort", () => observer.disconnect(), {
      once: true,
    });
  }
}

export const capabilityRuntime: CapabilityRuntime = {
  capability: CAPABILITY,
  async activate(ctx) {
    const activation = createActivation(ctx, CAPABILITY);
    const origin = telemetryRelay();
    if (origin && !activation.disposed()) {
      const lifetime = new AbortController();
      activation.onDispose(() => lifetime.abort());
      activation.register("background-job", {
        id: "telemetry.external",
        start: (signal) => {
          const stop = AbortSignal.any([signal, lifetime.signal]);
          if (stop.aborted) return;
          let session: AbortController | undefined;
          const sync = () => {
            if (!sharingTimelines()) {
              session?.abort();
              session = undefined;
            } else if (!session) {
              session = new AbortController();
              monitor(ctx, origin, AbortSignal.any([stop, session.signal]));
            }
          };
          stop.addEventListener("abort", watchTimelineSharing(sync), {
            once: true,
          });
          sync();
        },
      });
    }
    return activation.handle();
  },
};
