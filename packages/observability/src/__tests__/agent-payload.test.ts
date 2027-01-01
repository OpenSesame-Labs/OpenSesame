import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AgentPayloadRefused,
  REDACTED,
  SECRET_PATTERN,
  forAgent,
  looksLikeCredential,
  registerAgentSecret,
  scrubLocalSecrets,
} from "../agent-payload.js";

const here = dirname(fileURLToPath(import.meta.url));

/** Synthetic: `osk_` and 43 base64url characters, none of them a real key. */
const MODEL_KEY = `osk_${"A".repeat(43)}`;
const MODEL_KEY_PUNCTUATED = `osk_${"Ab_-".repeat(10)}Ab_`;

function expectRefused(value: string) {
  expect(looksLikeCredential(value)).toBe(true);
  expect(() => forAgent(value, {})).toThrow(AgentPayloadRefused);
}

describe("agent payload boundary", () => {
  it("scrubs configured secrets, their bare session form, and overlaps longest-first", () => {
    const env = {
      OPENSESAME_OPERATOR_TOKEN: " opaque-session:abcdefghij ",
      OPENSESAME_ACCESS_TOKEN: "abcdefgh",
      OPENSESAME_IDENTITY_TOKEN: "short",
      OPENSESAME_CLAIM_PEPPER: "",
    };
    expect(
      scrubLocalSecrets(
        "opaque-session:abcdefghij abcdefghij abcdefgh short",
        env,
      ),
    ).toBe(`${REDACTED} ${REDACTED} ${REDACTED} short`);
    expect(scrubLocalSecrets("safe", {})).toBe("safe");
    expect(scrubLocalSecrets("Stryker was here!", {})).toBe(
      "Stryker was here!",
    );
    expect(
      scrubLocalSecrets("prefixabcdefgh", {
        OPENSESAME_OPERATOR_TOKEN: "prefixopaque-session:abcdefgh",
      }),
    ).toBe("prefixabcdefgh");
    expect(
      scrubLocalSecrets("SENSITIVE", {
        OPENSESAME_ACCESS_TOKEN: ["x".repeat(15), "SENSITIVE"].join(""),
      }),
    ).toBe("SENSITIVE");
  });

  it.each([
    "secret://ref",
    "Bearer Operator: value",
    "client_secret",
    "clientSecret",
    "refresh_token",
    "refreshToken",
    "access_token",
    "accessToken",
    "private_key",
    "privateKey",
    '"authorization"',
    '"cookie"',
    "-----BEGIN PRIVATE KEY-----",
    "ghp_example",
  ])("refuses the credential marker %s", (value) => {
    expectRefused(value);
  });

  it.each([
    ["bare", MODEL_KEY],
    ["with every base64url character", MODEL_KEY_PUNCTUATED],
    ["in a sentence", `your key is ${MODEL_KEY}; it is shown once`],
    ["in a JSON string", JSON.stringify({ note: `key ${MODEL_KEY}` })],
    ["in a URL fragment", `https://app.example/keys#ref=${MODEL_KEY}`],
    ["under a DPoP header", `Authorization: DPoP ${MODEL_KEY}`],
    ["glued to a label", `model_key_${MODEL_KEY}`],
  ])("refuses a model key %s", (_where, value) => {
    expectRefused(value);
  });

  it.each([
    ["one character short", `osk_${"A".repeat(42)}`],
    ["a preview", "osk_AbCdEfGh"],
    ["a space inside the run", `osk_${"A".repeat(20)} ${"A".repeat(23)}`],
    ["the prefix in upper case", `OSK_${"A".repeat(43)}`],
    ["a word that holds the prefix", "kiosk_mode=on tabs=3"],
  ])("does not refuse %s", (_what, value) => {
    expect(looksLikeCredential(value)).toBe(false);
    expect(forAgent(value, {})).toBe(value);
  });

  it("matches the model-key rule of the shared scrubber spec", () => {
    const spec: { rules: { id: string; pattern: string }[] } = JSON.parse(
      readFileSync(
        join(here, "../../../../spec/log-scrub/log-scrub.json"),
        "utf8",
      ),
    );
    const rule = spec.rules.find((candidate) => candidate.id === "model-key");
    expect(SECRET_PATTERN.source).toBe(rule?.pattern);
  });

  it("returns scrubbed safe text and keeps the stable refusal contract", () => {
    expect(REDACTED).toBe("[REDACTED]");
    expect(
      forAgent("token=opaque-session:abcdefghij", {
        OPENSESAME_OPERATOR_TOKEN: "opaque-session:abcdefghij",
      }),
    ).toBe(`token=${REDACTED}`);
    expect(looksLikeCredential("token_type and user_code are metadata")).toBe(
      false,
    );
    expect(new AgentPayloadRefused().message).toBe("secret_in_agent_payload");
  });
});

const randomSecret = () => randomBytes(32).toString("hex");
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
  const handle = randomSecret();
  expect(
    scrubLocalSecrets(`echo ${handle}`, {
      OPENSESAME_AGENT_LAUNCH_HANDLE: handle,
    }),
  ).not.toContain(handle);
});

it("bounds known transient secrets and drops expired redaction entries", () => {
  freshClock();
  const value = randomSecret();
  registerAgentSecret(value, Date.now() + 1000);
  expect(forAgent(`echo ${value}`, {})).not.toContain(value);
  for (let index = 1; index < 64; index++)
    registerAgentSecret(randomSecret(), Date.now() + 1000);
  expect(() => registerAgentSecret(randomSecret(), Date.now() + 1000)).toThrow(
    "budget exceeded",
  );
  vi.advanceTimersByTime(1001);
  expect(forAgent(`echo ${value}`, {})).toContain(value);
  expect(() => registerAgentSecret(value, Date.now() + 300_001)).toThrow(
    "budget exceeded",
  );
});

// Move past the five-minute redaction budget even when tests are shuffled.
let clock = Date.UTC(2099, 0, 1);
function freshClock() {
  clock += 600_000;
  vi.useFakeTimers({ now: clock });
  return Date.now();
}

it("accepts exactly the lengths and lifetimes the budget names", () => {
  const now = freshClock();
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
  const now = freshClock();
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
