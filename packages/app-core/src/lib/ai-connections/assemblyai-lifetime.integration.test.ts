import { EventEmitter, once } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type AssemblyRunOptions,
  inferAssemblyAi,
} from "./assemblyai-inference.js";
import {
  type AssemblySpeechTarget,
  AssemblyTranscriptInterrupted,
  validateAssemblySpeechTarget,
} from "./assemblyai-target.js";
import {
  ASSEMBLY_KEY,
  type AssemblyPhase,
  assemblyTlsFixture,
} from "./assemblyai-tls.test-support.js";
import { ownedSpeechAudio } from "./speech-tls.test-support.js";
import type { AiConnectionTransport } from "./types.js";

type Local = Awaited<ReturnType<typeof assemblyTlsFixture>>;
const fixtures: Local[] = [];

async function fixture(hold?: AssemblyPhase) {
  const local = await assemblyTlsFixture();
  fixtures.push(local);
  if (hold) local.state.hold = hold;
  return local;
}

function infer(
  port: AiConnectionTransport,
  options: AssemblyRunOptions = {},
  owner = () => {},
) {
  return inferAssemblyAi(target(), ownedSpeechAudio(), port, owner, options);
}

function userOperation(local: Local, deletionAcknowledged: boolean) {
  const user = new AbortController();
  const operation = infer(local.port, { signal: user.signal });
  const rejected = expect(operation).rejects.toMatchObject({
    deletionAcknowledged,
  });
  return { user, rejected };
}

async function expectClosed(local: Local, phase?: AssemblyPhase) {
  const response = local.state.heldResponse;
  if (!response) throw new Error("Expected a held TLS response");
  if (!response.closed)
    await once(response, "close", { signal: AbortSignal.timeout(1000) });
  const row = phase
    ? local.records.find((record) => record.phase === phase)
    : local.records.at(-1);
  expect(row?.closed).toBe(true);
}
function target(): AssemblySpeechTarget {
  return {
    providerId: "assemblyai",
    baseUrl: "https://api.assemblyai.com/v2",
    model: "universal-3-5-pro",
    authentication: "api-key",
    apiKey: ASSEMBLY_KEY,
  };
}
function pollTimer(milliseconds: number, scheduled?: () => void) {
  const timer = globalThis.setTimeout;
  vi.spyOn(globalThis, "setTimeout").mockImplementation(
    (handler, delay, ...args) => {
      if (delay !== 2000) return timer(handler, delay, ...args);
      const handle = timer(handler, milliseconds, ...args);
      scheduled?.();
      return handle;
    },
  );
}
beforeEach(() => pollTimer(1));
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const local of fixtures.splice(0)) await local.close();
});

describe("AssemblyAI original authority, cancellation and deletion lifetime", () => {
  it("user cancellation physically closes a held poll then deletes only its captured job once", async () => {
    const local = await fixture("poll");
    const { user, rejected } = userOperation(local, true);
    await local.held;
    const poll = local.records.find((row) => row.phase === "poll");
    expect(poll).toMatchObject({
      authenticated: true,
      ended: false,
      closed: false,
    });
    user.abort();
    user.abort();
    await rejected;
    await expectClosed(local, "poll");
    expect(poll?.ended).toBe(false);
    expect(local.records.map((row) => row.phase)).toEqual([
      "upload",
      "create",
      "poll",
      "delete",
    ]);
    expect(local.records.at(-1)?.path).toBe(`/v2/transcript/${local.id}`);
    expect(local.records.some((row) => row.path.includes("cancel"))).toBe(
      false,
    );
  });
  it.each(["upload", "create"] as const)(
    "user cancel during held %s closes the socket and never guesses a deletion ID",
    async (phase) => {
      const local = await fixture(phase);
      const { user, rejected } = userOperation(local, false);
      await local.held;
      user.abort();
      await rejected;
      await expectClosed(local);
      expect(local.records.some((row) => row.phase === "delete")).toBe(false);
      expect(local.records.at(-1)?.ended).toBe(false);
    },
  );
  it.each(["caller", "owner", "transport"] as const)(
    "%s withdrawal physically closes every active stage without authenticated follow-up",
    async (reason) => {
      for (const phase of ["upload", "create", "poll", "delete"] as const) {
        const local = await fixture(phase);
        const caller = new AbortController();
        const owner = new AbortController();
        const port = {
          ...local.port,
          signal: AbortSignal.any([
            local.port.signal,
            caller.signal,
            owner.signal,
          ]),
        };
        const run = () => infer(port, {}, () => owner.signal.throwIfAborted());
        const operation = run();
        const rejected = expect(operation).rejects.toThrow();
        await local.held;
        const count = local.records.length;
        if (reason === "caller") caller.abort();
        else if (reason === "owner") owner.abort();
        else local.abort.abort();
        await rejected;
        await expectClosed(local);
        expect(local.records.at(-1)?.ended).toBe(false);
        expect(local.records).toHaveLength(count);
        await expect(run()).rejects.toThrow();
        expect(local.records).toHaveLength(count);
      }
    },
  );
  it.each(["signal", "fetch", "assertCurrent", "owner"] as const)(
    "rejects a late transcript and refuses cleanup after original %s replacement",
    async (change) => {
      const local = await fixture("poll");
      let current = true;
      const operation = infer(local.port, {}, () => {
        if (!current) throw new Error("Original custody ended");
      });
      const rejected = expect(operation).rejects.toThrow();
      await local.held;
      if (change === "signal") local.port.signal = new AbortController().signal;
      if (change === "fetch") local.port.fetch = vi.fn();
      if (change === "assertCurrent") local.port.assertCurrent = () => {};
      if (change === "owner") current = false;
      local.release();
      await rejected;
      await expectClosed(local);
      expect(local.records.map((row) => row.phase)).toEqual([
        "upload",
        "create",
        "poll",
      ]);
    },
  );
  it("preserves the exact original fetch receiver and finite HTTP policy across upload/create/poll/delete", async () => {
    const local = await fixture();
    const original = local.port.fetch;
    let calls = 0;
    local.port.fetch = function (this: AiConnectionTransport, input, init) {
      expect(this).toBe(local.port);
      expect(init).toMatchObject({
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
        referrerPolicy: "no-referrer",
      });
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      expect(init?.signal).not.toBe(local.port.signal);
      calls++;
      return original.call(this, input, init);
    };
    await expect(infer(local.port)).resolves.toHaveProperty("answer");
    expect(calls).toBe(5);
  });
  it("cancels an owned job during the real 2s wait without dispatching a GET", async () => {
    vi.restoreAllMocks();
    const local = await fixture();
    // The first poll delay starts after the client captures the job ID.
    const delay = new EventEmitter();
    pollTimer(2000, () => delay.emit("scheduled"));
    const scheduled = once(delay, "scheduled", {
      signal: AbortSignal.timeout(1000),
    });
    const { user, rejected } = userOperation(local, true);
    await scheduled;
    expect(local.records.find((row) => row.phase === "create")?.ended).toBe(
      true,
    );
    user.abort();
    await rejected;
    expect(local.records.map((row) => row.phase)).toEqual([
      "upload",
      "create",
      "delete",
    ]);
  });
  it("bounds a held poll with a narrowed workflow deadline and still requests owned deletion", async () => {
    const local = await fixture("poll");
    const operation = infer(local.port, { timeoutMs: 200 });
    const rejected = expect(operation).rejects.toThrow("workflow deadline");
    await local.held;
    await rejected;
    await expectClosed(local, "poll");
    expect(local.records.at(-1)?.phase).toBe("delete");
  });
  it("continues a single bounded DELETE after user cancel during cleanup, without accepting a transcript", async () => {
    const local = await fixture("delete");
    const { user, rejected } = userOperation(local, true);
    await local.held;
    user.abort();
    expect(local.records.at(-1)?.closed).toBe(false);
    local.release();
    await rejected;
    expect(local.records.filter((row) => row.phase === "delete")).toHaveLength(
      1,
    );
  });
  it("reports removal unconfirmed when the cancellation DELETE fails instead of claiming provider processing stopped", async () => {
    const local = await fixture("poll");
    local.state.phase = "delete";
    local.state.mode = "forbidden";
    const { user, rejected } = userOperation(local, false);
    await local.held;
    user.abort();
    await rejected;
    expect(local.records.filter((row) => row.phase === "delete")).toHaveLength(
      1,
    );
    expect(new AssemblyTranscriptInterrupted(false).message).toContain(
      "not confirmed",
    );
    expect(new AssemblyTranscriptInterrupted(true).message).toContain(
      "processing or charges may continue",
    );
  });
  it("does not dispatch any request for an already cancelled user", async () => {
    const local = await fixture();
    const user = new AbortController();
    user.abort();
    await expect(
      infer(local.port, {
        signal: user.signal,
      }),
    ).rejects.toMatchObject({ deletionAcknowledged: false });
    expect(local.records).toEqual([]);
  });
  it("rejects reentrant transport replacement inside the original owner before upload", async () => {
    const local = await fixture();
    await expect(
      infer(local.port, {}, () => {
        local.port.signal = new AbortController().signal;
      }),
    ).rejects.toMatchObject({ code: "stale" });
    expect(local.records).toEqual([]);
  });
  it("bounds a held cleanup DELETE to its requested 10s budget and physically closes it", async () => {
    const local = await fixture("delete");
    const timeout = AbortSignal.timeout;
    const deadlines = vi
      .spyOn(AbortSignal, "timeout")
      .mockImplementation((milliseconds) =>
        timeout(milliseconds === 10_000 ? 100 : milliseconds),
      );
    const operation = infer(local.port);
    const rejected = expect(operation).rejects.toThrow(
      "Remote transcript removal was not confirmed",
    );
    await local.held;
    await rejected;
    await expectClosed(local);
    expect(local.records.at(-1)).toMatchObject({
      phase: "delete",
      ended: false,
    });
    expect(local.records.filter((row) => row.phase === "delete")).toHaveLength(
      1,
    );
    expect(deadlines).toHaveBeenCalledWith(10_000);
  });
  it.each(["upload", "delete"] as const)(
    "closes an unread denied %s response on local operation exit",
    async (phase) => {
      const local = await fixture(phase);
      local.state.phase = phase;
      local.state.mode = "forbidden";
      const operation = infer(local.port, {}, () => {});
      const rejected = expect(operation).rejects.toThrow();
      await local.held;
      await rejected;
      await expectClosed(local);
      expect(local.records.at(-1)).toMatchObject({ phase, ended: false });
      expect(
        local.records.filter((row) => row.phase === "delete"),
      ).toHaveLength(phase === "delete" ? 1 : 0);
    },
  );
  it("validates public targets without admitting absent credentials to inference", () => {
    expect(
      validateAssemblySpeechTarget({ ...target(), apiKey: "" }, false).apiKey,
    ).toBe("");
    expect(() =>
      validateAssemblySpeechTarget({ ...target(), apiKey: "" }),
    ).toThrow();
  });
});
