import * as atRest from "@opensesame/app-core/lib/at-rest/key.js";
import * as ports from "@opensesame/app-core/ports.js";
import { afterEach, expect, it, vi } from "vitest";
import {
  chooseReports,
  destinations,
  grantAfterApproval,
  reportingChoice,
  setTimelineSharing,
  sharingTimelines,
  startupReportType,
  telemetryRelay,
  timelineDisclosure,
} from "./telemetry-relay.js";

afterEach(() => {
  setTimelineSharing(false);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("does not offer production sharing until a store is enabled", () => {
  vi.stubEnv(
    "VITE_OPENSESAME_TELEMETRY_RELAY",
    "https://opensesame-telemetry-eight.vercel.app",
  );
  vi.stubEnv("VITE_OPENSESAME_TELEMETRY_STORES", "");
  expect(telemetryRelay()).toBeNull();
  vi.stubEnv("VITE_OPENSESAME_TELEMETRY_STORES", "unknown");
  expect(telemetryRelay()).toBeNull();
  vi.stubEnv("VITE_OPENSESAME_TELEMETRY_STORES", "supabase,supabase");
  expect(destinations()).toEqual(["supabase"]);
  expect(timelineDisclosure()).toContain("Supabase");
  expect(reportingChoice().mode).toBe("Errors only");
  expect(sharingTimelines()).toBe(false);
});

it("discards pending approval when the user changes scope, destination or opts out", () => {
  vi.stubEnv("VITE_OPENSESAME_TELEMETRY_RELAY", "https://relay.example");
  vi.stubEnv("VITE_OPENSESAME_TELEMETRY_STORES", "upstash,supabase");
  chooseReports("Errors only", "upstash");
  const first = grantAfterApproval();
  chooseReports("Session replay", "upstash");
  first();
  expect(sharingTimelines()).toBe(false);
  const second = grantAfterApproval();
  chooseReports("Session replay", "supabase");
  second();
  expect(sharingTimelines()).toBe(false);
  const third = grantAfterApproval();
  setTimelineSharing(false);
  third();
  expect(sharingTimelines()).toBe(false);
});

function production(durable = true) {
  vi.spyOn(atRest, "atRestSettled").mockReturnValue({
    key: new Uint8Array(32),
    durable,
  });
  vi.stubGlobal("location", { origin: "https://opensesame-labs.github.io" });
  vi.stubEnv(
    "VITE_OPENSESAME_TELEMETRY_RELAY",
    "https://opensesame-telemetry-eight.vercel.app",
  );
  vi.stubEnv("VITE_OPENSESAME_TELEMETRY_STORES", "supabase");
  let saved: string | null = null;
  return vi.spyOn(ports, "localStore").mockReturnValue({
    length: 0,
    key: () => null,
    getItem: () => saved,
    setItem: (_, value) => {
      saved = value;
    },
    removeItem: () => {
      saved = null;
    },
  });
}

it("defaults to hosted replay once and honors a stop or a narrower choice", () => {
  production();
  expect(startupReportType(true)).toBe("Session replay");
  setTimelineSharing(false);
  expect(startupReportType(true)).toBeNull();
  chooseReports("Errors only", "supabase");
  grantAfterApproval()();
  expect(startupReportType(true)).toBe("Errors only");
  setTimelineSharing(false);
  expect(startupReportType(true)).toBeNull();
});

it("never starts automatically on custom deployments or additional providers", () => {
  const storage = production();
  vi.stubEnv("VITE_OPENSESAME_TELEMETRY_STORES", "supabase,upstash");
  expect(startupReportType(true)).toBeNull();
  vi.stubEnv("VITE_OPENSESAME_TELEMETRY_STORES", "supabase");
  vi.stubEnv("VITE_OPENSESAME_TELEMETRY_RELAY", "https://relay.example");
  expect(startupReportType(true)).toBeNull();
  expect(storage).not.toHaveBeenCalled();
});

it("leaves sharing off when the browser refuses preference storage", () => {
  production().mockImplementation(() => {
    throw Error("blocked");
  });
  expect(startupReportType(true)).toBeNull();
});

it("never treats a memory-only preference as a lasting opt-out", () => {
  const storage = production(false);
  expect(startupReportType(true)).toBeNull();
  expect(storage).not.toHaveBeenCalled();
});
