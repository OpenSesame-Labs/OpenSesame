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
