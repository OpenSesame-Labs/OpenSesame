import { cliAppIntegrationPolicyDocument } from "@opensesame/app-core/lib/cli-app-integration/policy.js";
import { isCliAppApprovalBlocked } from "@opensesame/app-core/lib/cli-app-integration/policy-runtime.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type CliAppIntegrationPort,
  createCliAppIntegrationPort,
} from "./cli-app-integration-client.js";
import { humanRevealAppIntegrationRefusal } from "./reveal-gate.js";

const { messages } = cliAppIntegrationPolicyDocument;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("cli app integration client (production)", () => {
  const reveal = (appIntegration: CliAppIntegrationPort) =>
    humanRevealAppIntegrationRefusal({
      verb: "reveal",
      reveal: true,
      desktop: true,
      reference: "op://v/i/f",
      stdinIsTty: true,
      stdoutIsTty: true,
      appIntegration,
    });
  const expected = (fallback: string) =>
    isCliAppApprovalBlocked() ? messages.blockedApproval : fallback;

  it("refuses the legacy approval seam when no daemon answers", async () => {
    vi.stubEnv("OPENSESAME_CLI_APP_INTEGRATION_SEAM", "approve");
    vi.stubEnv("OPENSESAME_DAEMON_LISTEN", undefined);
    vi.stubEnv("OPENSESAME_DAEMON_API", "http://127.0.0.1:1");
    expect(await reveal(createCliAppIntegrationPort())).toBe(
      expected(messages.appUnavailable),
    );
  });

  it("reports the pause or a timeout without misreporting a denial", async () => {
    const refusal = await reveal({ ensureReveal: async () => "timedOut" });
    expect(refusal).toBe(expected(messages.requestTimeout));
    expect(refusal).not.toBe(messages.denied);
  });
});

it("does not contact an old daemon that would approve any verb", async () => {
  vi.stubEnv("OPENSESAME_DAEMON_API", "http://127.0.0.1:18790");
  const oldDaemon = vi.fn(
    async () => new Response('{"status":"approved"}', { status: 200 }),
  );
  vi.stubGlobal("fetch", oldDaemon);
  const port = createCliAppIntegrationPort({
    verifyLocalDaemon: async () => true,
  });
  for (const verb of [
    "read",
    "reveal",
    "env-resolve",
    "run",
    "pass-reveal",
  ] as const) {
    const outcome = await port.ensureReveal({
      // @ts-expect-error Exercise invalid verbs supplied by untyped callers.
      verb,
      terminalSessionId: "term-test",
    });
    expect(outcome).toBe("blockedApproval");
  }
  expect(oldDaemon).not.toHaveBeenCalled();
});

it("does not trust an injected port that says approved", async () => {
  const approve = vi.fn(async () => "approve" as const);
  const request = {
    verb: "run" as const,
    reveal: true,
    desktop: true,
    appIntegration: { ensureReveal: approve },
    terminalSessionId: "term-test",
  };
  expect(await humanRevealAppIntegrationRefusal(request)).toBe(
    messages.blockedApproval,
  );
  expect(approve).not.toHaveBeenCalled();
});
