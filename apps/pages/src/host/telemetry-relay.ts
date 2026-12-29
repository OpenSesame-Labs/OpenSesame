/**
 * The telemetry relay this build was stamped with. Startup screens read it, so
 * it stays apart from `capability-artifacts.ts`: that file names every
 * capability's lazy module, and sharing a chunk with it would let an awaited
 * panel lead back to the runtime that awaits it.
 */

/** Only a public HTTPS origin may be stamped into the client. */
export function telemetryRelay(): string | null {
  const value = import.meta.env.VITE_OPENSESAME_TELEMETRY_RELAY;
  if (!value) return null;
  try {
    const { origin, protocol } = new URL(value);
    return protocol === "https:" && [origin, `${origin}/`].includes(value)
      ? origin
      : null;
  } catch {
    return null;
  }
}

export function featureEnv(identityApi: boolean) {
  return { identityApi, telemetryRelay: telemetryRelay() !== null };
}

// A stored capability selection (including a legacy default) cannot authorize
// external traffic. Only the explicit controls grant it for this document.
let consent: string | null = null;
const listeners = new Set<() => void>();

export function sharingTimelines() {
  return consent !== null && consent === telemetryRelay();
}

export function setTimelineSharing(enabled: boolean) {
  consent = enabled ? telemetryRelay() : null;
  for (const notify of listeners) notify();
}

export function watchTimelineSharing(notify: () => void) {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}

export function timelineDisclosure() {
  return telemetryRelay() === "https://opensesame-telemetry-eight.vercel.app"
    ? "Vercel receives your IP address. Upstash stores encrypted events in US East for 30 minutes."
    : "The relay receives your IP address.";
}
