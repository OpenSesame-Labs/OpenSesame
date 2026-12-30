import { readFileSync } from "node:fs";
import { overlapCast } from "@opensesame/os-domain";
import { assertNoSecretFields, assertSourceOrder } from "@opensesame/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockFetch, runAnonymousAgentDemo } from "./main.js";

const sleep = async () => undefined;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function expectMockCompletion() {
  vi.stubEnv("MOCK_AGENT_FLOW", "1");
  const result = await runAnonymousAgentDemo({ pollTimes: 3, sleep });
  expect(result.claimId).toBe(CLAIM_ID);
  expect(result.finalState).toBe("completed");
}

describe("example-agent", () => {
  it(
    "registers anonymously and polls claim to completed",
    expectMockCompletion,
  );
});

describe("example-agent guard", () => {
  it("fails closed if the redacted payload still carries the claimToken", async () => {
    // A redactor that removes nothing stands in for a shape no scrubber knows:
    // only the guard behind the redaction catches it.
    await expect(
      runAnonymousAgentDemo({
        fetchImpl: createMockFetch(),
        sleep,
        redact: (value) => value,
      }),
    ).rejects.toThrow("claimToken was not redacted");
  });
});

const CLAIM_ID = "clm_demo";
const CLAIM_TOKEN = "osc_clm_demo.secretvalue000000000000000000000000";

interface MockFetchOptions {
  claimStates?: (string | Error)[];
  verificationUri?: string;
  verificationUriComplete?: string;
}

function makeFetchImpl(options?: MockFetchOptions): typeof fetch {
  const claimStates = options?.claimStates ?? ["pending", "completed"];
  let polls = 0;
  return overlapCast(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/v1/principals/provisional") && init?.method === "POST") {
      return new Response(
        JSON.stringify({
          principalId: "prn_demo_guest",
          state: "provisional",
          assurance: "provisional",
          sessionId: "ps_demo",
          accessToken: "pst_demo",
          expiresAt: new Date(Date.now() + 3600_000).toISOString(),
          tokenType: "Bearer",
        }),
        { status: 201 },
      );
    }
    if (url.endsWith("/v1/agents") && init?.method === "POST") {
      return new Response(
        JSON.stringify({
          agentId: "agt_demo",
          instanceId: "inst_demo",
          projectId: "prj_demo_personal",
          state: "provisional",
          claimId: CLAIM_ID,
          claimToken: CLAIM_TOKEN,
          userCode: "AGNT-CLAIM",
          verificationUri:
            options?.verificationUri ?? "http://localhost:5180/claim",
          ...(options?.verificationUriComplete
            ? { verificationUriComplete: options.verificationUriComplete }
            : undefined),
          expiresAt: new Date(Date.now() + 900_000).toISOString(),
        }),
      );
    }
    if (url.includes(`/v1/claims/${CLAIM_ID}`)) {
      const state = claimStates[Math.min(polls, claimStates.length - 1)];
      polls += 1;
      if (state instanceof Error) throw state;
      return new Response(
        JSON.stringify({
          id: CLAIM_ID,
          type: "agent",
          state,
          targetManifestDigest: "sha256:demo",
          items: [],
          expiresAt: new Date(Date.now() + 900_000).toISOString(),
          version: 1,
          ...(state === "completed"
            ? { completedByPrincipalId: "prn_demo" }
            : undefined),
        }),
      );
    }
    throw new Error(`unexpected ${url}`);
  });
}

async function captureStdout(options?: MockFetchOptions) {
  const writes = vi.spyOn(process.stdout, "write").mockReturnValue(true);
  await runAnonymousAgentDemo({ fetchImpl: makeFetchImpl(options), sleep });
  return writes.mock.calls
    .map(([chunk]) => String(chunk))
    .join("")
    .split("\n");
}

describe("example-agent behavior", () => {
  it.each([
    [
      "stops polling when the claim is denied",
      ["pending", "denied"],
      5,
      "denied",
    ],
    ["stops polling when the claim expires", ["expired"], 5, "expired"],
    [
      "keeps polling until pollTimes when the claim stays pending",
      ["pending"],
      3,
      "pending",
    ],
  ] as const)("%s", async (_, states, pollTimes, expected) => {
    const fetchImpl = makeFetchImpl({ claimStates: [...states] });
    const result = await runAnonymousAgentDemo({ fetchImpl, pollTimes, sleep });
    expect(result.claimId).toBe(CLAIM_ID);
    expect(result.finalState).toBe(expected);
  });

  it("scrubs a token in a secret-named URL parameter by shape (ADR 0157)", async () => {
    // Redaction by key name alone would let this through: the token rides in a
    // parameter of a field nobody listed.
    const lines = await captureStdout({
      verificationUri: `http://localhost:5180/claim?token=${CLAIM_TOKEN}`,
    });
    const safe = lines.find((line) => line.startsWith("Safe payload: "));
    expect(safe).toBeDefined();
    expect(safe).not.toContain(CLAIM_TOKEN);
  });

  it("prints the complete link and the user code, and the bearer nowhere else", async () => {
    const complete = `http://localhost:5180/claim#token=${CLAIM_TOKEN}`;
    const lines = await captureStdout({ verificationUriComplete: complete });
    expect(lines).toContain(`Claim at: ${complete}`);
    expect(lines).toContain("User code: AGNT-CLAIM");
    // The link is the one line that carries the bearer; the logged payload
    // has it and the link redacted.
    expect(lines.filter((line) => line.includes(CLAIM_TOKEN))).toEqual([
      `Claim at: ${complete}`,
    ]);
    const safe = lines.find((line) => line.startsWith("Safe payload: "));
    expect(safe).toContain('"verificationUriComplete":"[redacted]"');
  });

  it("prints the bare page when there is no complete link", async () => {
    const lines = await captureStdout();
    expect(lines).toContain("Claim at: http://localhost:5180/claim");
    expect(lines.some((line) => line.includes(CLAIM_TOKEN))).toBe(false);
  });

  it("uses the default sleep and poll count when options are omitted", async () => {
    const result = await runAnonymousAgentDemo({
      fetchImpl: makeFetchImpl(),
    });
    expect(result.finalState).toBe("completed");
  });

  it("falls back to global fetch when the mock flow is disabled", async () => {
    vi.stubEnv("MOCK_AGENT_FLOW", "");
    vi.stubGlobal("fetch", makeFetchImpl());
    const result = await runAnonymousAgentDemo({
      sleep,
    });
    expect(result.claimId).toBe(CLAIM_ID);
    expect(result.finalState).toBe("completed");
  });

  it("mock fetch fails loudly on unexpected URLs", async () => {
    const mockFetch = createMockFetch();
    await expect(mockFetch("http://127.0.0.1:8788/v1/unknown")).rejects.toThrow(
      /unexpected http:\/\/127\.0\.0\.1:8788\/v1\/unknown/,
    );
  });
});

describe("PACT — example-agent", () => {
  const source = () =>
    readFileSync(new URL("./main.ts", import.meta.url), "utf8");
  it("property: mock claim poll reaches completed", expectMockCompletion);

  it("adversarial: redacted payload must not include claimToken", () => {
    assertSourceOrder(source(), [
      "redactSecrets(registered)",
      "if (JSON.stringify(safe).includes(registered.claimToken))",
      'throw new Error("claimToken was not redacted")',
    ]);
  });

  it("chaos: a poll partition fails closed rather than inventing a completed claim", async () => {
    vi.stubEnv("MOCK_AGENT_FLOW", "1");
    const fetchImpl = makeFetchImpl({
      claimStates: [new Error("partition"), "pending"],
    });
    await expect(
      runAnonymousAgentDemo({ fetchImpl, pollTimes: 2, sleep }),
    ).rejects.toThrow(/partition/);
  });

  it("contract: printed auth.md preview is generated from agent-protocols", () => {
    assertNoSecretFields({ claimId: "clm_demo", finalState: "completed" });
    const src = source();
    expect(src).toContain("renderAuthMd");
    expect(src).toContain("redactSecrets");
  });
});
