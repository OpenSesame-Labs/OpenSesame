import { randomBytes } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import {
  forAgent,
  registerAgentSecret,
  scrubLocalSecrets,
} from "../agent-payload.js";

afterEach(() => {
  vi.useRealTimers();
});

it("refuses scoped credentials and launch handles in model payloads", () => {
  for (const payload of [
    "agent-capability:abc",
    '{"launch_handle":"hidden"}',
    '{"launchHandle":"hidden"}',
  ])
    expect(() => forAgent(payload, {})).toThrow("secret_in_agent_payload");
  const handle = randomBytes(32).toString("hex");
  expect(
    scrubLocalSecrets(`echo ${handle}`, {
      OPENSESAME_AGENT_LAUNCH_HANDLE: handle,
    }),
  ).not.toContain(handle);
});

it("bounds known transient secrets and drops expired redaction entries", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2099-01-01T00:00:00Z"));
  const value = randomBytes(32).toString("hex");
  registerAgentSecret(value, Date.now() + 1000);
  expect(forAgent(`echo ${value}`, {})).not.toContain(value);
  for (let index = 1; index < 64; index++)
    registerAgentSecret(randomBytes(32).toString("hex"), Date.now() + 1000);
  expect(() =>
    registerAgentSecret(randomBytes(32).toString("hex"), Date.now() + 1000),
  ).toThrow("budget exceeded");
  vi.advanceTimersByTime(1001);
  expect(forAgent(`echo ${value}`, {})).toContain(value);
  expect(() => registerAgentSecret(value, Date.now() + 300_001)).toThrow(
    "budget exceeded",
  );
});

/** Far enough past every other test here that their entries have expired. */
function freshClock(at: string): number {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(at));
  return Date.now();
}

it("accepts exactly the lengths and lifetimes the budget names", () => {
  const now = freshClock("2099-02-01T00:00:00Z");
  const refused = "agent secret redaction budget exceeded";
  for (const [value, expiresAt] of [
    ["x".repeat(7), now + 1000],
    ["x".repeat(4097), now + 1000],
    ["x".repeat(8), Number.NaN],
    ["x".repeat(8), Number.NEGATIVE_INFINITY],
    ["x".repeat(8), now],
    ["x".repeat(8), now + 300_001],
  ] as const) {
    expect(() => registerAgentSecret(value, expiresAt)).toThrow(refused);
    expect(scrubLocalSecrets(value, {})).toBe(value);
  }
  for (const [value, expiresAt] of [
    ["y".repeat(8), now + 1],
    ["z".repeat(4096), now + 300_000],
  ] as const) {
    registerAgentSecret(value, expiresAt);
    expect(scrubLocalSecrets(value, {})).toBe("[REDACTED]");
  }
  vi.advanceTimersByTime(1);
  expect(scrubLocalSecrets("y".repeat(8), {})).toBe("y".repeat(8));
  expect(scrubLocalSecrets("z".repeat(4096), {})).toBe("[REDACTED]");
});

it("renews a known secret at capacity and reuses expired places", () => {
  const now = freshClock("2099-03-01T00:00:00Z");
  const secret = (index: number) => `transient-${index}-secret`;
  for (let index = 0; index < 64; index++)
    registerAgentSecret(secret(index), now + 1000);
  registerAgentSecret(secret(0), now + 2000);
  vi.advanceTimersByTime(1000);
  // Only the renewed one is still live, so there is room again.
  registerAgentSecret(secret(64), now + 2000);
  expect(
    scrubLocalSecrets([secret(0), secret(1), secret(64)].join(" "), {}),
  ).toBe(`[REDACTED] ${secret(1)} [REDACTED]`);
});
