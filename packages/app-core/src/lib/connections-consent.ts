import { type BoundaryValue, isJsonObject } from "@opensesame/os-domain";
import { page, pageOrigin } from "../ports.js";
import type { Connection } from "./connections.js";

export type ConsentOutcome =
  | { result: "active"; connection: Connection }
  | { result: "failed"; connection: Connection }
  | { result: "abandoned" };

function settled(connection: Connection | null): ConsentOutcome | undefined {
  if (!connection || connection.status === "pending") return;
  return connection.status === "active"
    ? { result: "active", connection }
    : { result: "failed", connection };
}

const POLL_MS = 1500;
const CONSENT_TIMEOUT_MS = 5 * 60_000;

/**
 * Wait for the consent popup's round trip. Connect bounces the popup back to
 * this app, which tells its opener from its own origin, so that is the one
 * origin a message may come from; the poll settles it when no message does.
 */
export async function waitForConsent(
  getConnection: (id: string) => Promise<Connection>,
  connectionId: string,
  popup: Window | null,
  signal?: AbortSignal,
): Promise<ConsentOutcome> {
  const origin = pageOrigin();
  const deadline = Date.now() + CONSENT_TIMEOUT_MS;

  const host = page();
  let delay = POLL_MS;
  let wake: (() => void) | undefined;
  let notified = false;
  const onMessage = (event: MessageEvent) => {
    if (event.origin !== origin || (popup && event.source !== popup)) return;
    const data: BoundaryValue = event.data;
    if (
      !isJsonObject(data) ||
      data.type !== "opensesame:connection" ||
      data.connectionId !== connectionId
    )
      return;
    notified = true;
    wake?.();
  };
  const resume = () => {
    if (host.visibilityState === "visible") wake?.();
  };
  const cancel = () => wake?.();
  host.addEventListener("message", onMessage);
  const unsubscribe = host.onVisibilityChange(resume);
  signal?.addEventListener("abort", cancel);
  const expired = () => signal?.aborted || Date.now() >= deadline;
  try {
    let closing = false;
    while (!expired()) {
      // A callback or return to the tab wins over the lost-message fallback.
      // Keep only the deadline timer while another tab owns attention.
      const remaining = deadline - Date.now();
      const hidden = host.visibilityState === "hidden";
      if (!notified)
        await new Promise<void>((resolve) => {
          const timer = setTimeout(
            resolve,
            hidden ? remaining : Math.min(delay, remaining),
          );
          wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
      wake = undefined;
      if (expired()) break;
      if (!notified && host.visibilityState === "hidden") continue;
      notified = false;
      const connection = await getConnection(connectionId).catch(() => null);
      if (signal?.aborted) break;
      const outcome = settled(connection);
      if (outcome) return outcome;
      if (closing) break;
      closing = popup?.closed === true;
      delay = closing ? POLL_MS : Math.min(delay * 2, 15_000);
    }
    return { result: "abandoned" };
  } finally {
    unsubscribe();
    signal?.removeEventListener("abort", cancel);
    host.removeEventListener("message", onMessage);
  }
}
