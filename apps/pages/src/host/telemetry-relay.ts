/**
 * The telemetry relay this build was stamped with. Startup screens read it, so
 * it stays apart from `capability-artifacts.ts`: that file names every
 * capability's lazy module, and sharing a chunk with it would let an awaited
 * panel lead back to the runtime that awaits it.
 */

/** Only a public HTTPS origin may be stamped into the client. */
function configuredRelay(): string | null {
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

const hosted = "https://opensesame-telemetry-eight.vercel.app";
export const reportTypes = [
  "Errors only",
  "Errors and performance",
  "Session replay",
] as const;
export type ReportType = (typeof reportTypes)[number];
export type Destination = "supabase" | "upstash" | "relay";
export const storeNames = {
  supabase: "Supabase",
  upstash: "Upstash Redis",
  relay: "Configured relay",
};

export function destinations(): Destination[] {
  const list = import.meta.env.VITE_OPENSESAME_TELEMETRY_STORES;
  if (!list) return configuredRelay() === hosted ? [] : ["relay"];
  const names = String(list)
    .split(",")
    .map((s) => s.trim());
  return [...new Set(names.filter((s) => s === "supabase" || s === "upstash"))];
}

export function telemetryRelay() {
  return destinations().length ? configuredRelay() : null;
}

export function featureEnv(identityApi: boolean) {
  return { identityApi, telemetryRelay: telemetryRelay() !== null };
}

// A stored capability selection (including a legacy default) cannot authorize
// external traffic. Only the explicit controls grant it for this document.
let consent: string | null = null;
type ReportingChoice = { mode: ReportType; store: Destination };
let choice: ReportingChoice = {
  mode: "Errors only",
  store: "relay",
};
export function reportingChoice() {
  const stores = destinations();
  if (!stores.includes(choice.store))
    choice = { mode: "Errors only", store: stores[0] ?? "relay" };
  return choice;
}

export function chooseReports(mode: string, store: string) {
  const next = reportTypes.find((x) => x === mode);
  const target = destinations().find((x) => x === store);
  if (sharingTimelines() || !next || !target) return;
  choice = { mode: next, store: target };
  for (const notify of listeners) notify();
}

export function grantAfterApproval() {
  const proposal = reportingChoice();
  const relay = telemetryRelay();
  return () => {
    if (proposal === reportingChoice() && relay === telemetryRelay())
      setTimelineSharing(true);
  };
}
const listeners = new Set<() => void>();

export function sharingTimelines() {
  return consent !== null && consent === telemetryRelay();
}

export function setTimelineSharing(enabled: boolean) {
  if (!enabled) choice = { ...choice };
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
  const { mode, store } = reportingChoice();
  const network =
    telemetryRelay() === hosted
      ? "Vercel receives your IP address."
      : "The relay receives your IP address.";
  const retention =
    store === "relay"
      ? ""
      : ` ${storeNames[store]} stores encrypted reports in US East for 30 minutes.`;
  const details =
    mode === "Session replay"
      ? "Records screen types, clicks, timing and errors."
      : mode === "Errors only"
        ? "Sends error events without messages or screen names."
        : "Sends errors, load time and slow tasks without screen names.";
  return `${details} ${network}${retention}`;
}
