import { afterEach, describe, expect, it, vi } from "vitest";
import { inferSpeechAi } from "./speech-inference.js";
import type { AiSpeechTarget } from "./speech-target.js";
import {
  SCRIBE_TOKEN,
  ownedSpeechAudio,
  speechTlsFixture,
} from "./speech-tls.test-support.js";

const fixtures: Awaited<ReturnType<typeof speechTlsFixture>>[] = [];
async function fixture(baseUrl?: string) {
  const local = await speechTlsFixture(baseUrl);
  fixtures.push(local);
  return local;
}
function target(baseUrl = "https://api.elevenlabs.io/v1"): AiSpeechTarget {
  return {
    providerId: "elevenlabs",
    baseUrl,
    model: "scribe_v2",
    authentication: "api-key",
    apiKey: SCRIBE_TOKEN,
  };
}
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const local of fixtures.splice(0)) await local.close();
});
describe("finite Scribe transcription over independently owned verified TLS", () => {
  it("physically closes a held TLS stream on original owner withdrawal without a late answer", async () => {
    const local = await fixture();
    local.state.mode = "held";
    const operation = inferSpeechAi(
      target(),
      ownedSpeechAudio(),
      local.port,
      () => {},
    );
    const rejection = expect(operation).rejects.toThrow();
    await local.held;
    expect(local.records[0]).toMatchObject({
      authenticated: true,
      ended: false,
      closed: false,
    });
    local.abort.abort();
    await rejection;
    await vi.waitFor(() => expect(local.records[0]?.closed).toBe(true));
    expect(local.records[0]?.ended).toBe(false);
    await expect(
      inferSpeechAi(target(), ownedSpeechAudio(), local.port, () => {}),
    ).rejects.toThrow();
    expect(local.records).toHaveLength(1);
  });
  it.each(["abort", "signal", "fetch", "assertCurrent", "owner"])(
    "retains the original transport across multipart serialization: %s",
    async (change) => {
      const local = await fixture();
      let current = true;
      const serialize = Request.prototype.arrayBuffer;
      vi.spyOn(Request.prototype, "arrayBuffer").mockImplementationOnce(
        async function (this: Request) {
          const body = await serialize.call(this);
          if (change === "abort") local.abort.abort();
          if (change === "signal")
            local.port.signal = new AbortController().signal;
          if (change === "fetch") local.port.fetch = vi.fn();
          if (change === "assertCurrent") local.port.assertCurrent = () => {};
          if (change === "owner") current = false;
          return body;
        },
      );
      await expect(
        inferSpeechAi(target(), ownedSpeechAudio(), local.port, () => {
          if (!current) throw new Error("Original owner ended");
        }),
      ).rejects.toThrow();
      expect(local.records).toHaveLength(0);
    },
  );
  it("rejects withdrawal inside an owner callback before HTTP", async () => {
    const local = await fixture();
    await expect(
      inferSpeechAi(target(), ownedSpeechAudio(), local.port, () => {
        local.port.signal = new AbortController().signal;
      }),
    ).rejects.toMatchObject({ code: "stale" });
    expect(local.records).toHaveLength(0);
  });
});
