import { afterEach, expect, it, vi } from "vitest";
import {
  chooseReports,
  destinations,
  grantAfterApproval,
  reportingChoice,
  setTimelineSharing,
  sharingTimelines,
  telemetryRelay,
  timelineDisclosure,
} from "./telemetry-relay.js";

afterEach(() => {
  setTimelineSharing(false);
  vi.unstubAllEnvs();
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
