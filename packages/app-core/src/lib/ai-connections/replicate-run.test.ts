import { afterEach, expect, it, vi } from "vitest";
import {
  type CapturedAiRequest,
  aiHttpFixture,
} from "./protocol.test-support.js";
import { runReplicatePrediction } from "./replicate-run.js";
import {
  type ReplicateConnection,
  type ReplicateInput,
  type ReplicatePrediction,
  ReplicatePredictionInterrupted,
  type ReplicateRunOptions,
} from "./replicate-types.js";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()?.();
  vi.restoreAllMocks();
});
const connection = (baseUrl: string): ReplicateConnection => ({
  baseUrl,
  model: "owner/model",
  authentication: "api-key",
  apiKey: "replicate-private-token",
});

type Reply = Pick<ReplicatePrediction, "status" | "output"> & {
  error?: string;
  httpStatus?: number;
};

async function prediction(
  id: string,
  reply: (request: CapturedAiRequest) => Reply | undefined,
) {
  const fixture = await aiHttpFixture((request, response) => {
    const result = reply(request);
    if (!result) return; // A held poll stays open until the caller aborts.
    const { httpStatus = 200, ...body } = result;
    response.writeHead(httpStatus, { "content-type": "application/json" });
    response.end(JSON.stringify({ id, ...body }));
  });
  cleanups.push(fixture.close);
  const { transport, baseUrl, lifetime, requests } = fixture;
  function run({
    input = {},
    check = transport.assertCurrent,
    ...options
  }: ReplicateRunOptions & {
    input?: ReplicateInput;
    check?: () => void;
  } = {}) {
    return runReplicatePrediction(
      connection(baseUrl),
      input,
      transport,
      check,
      options,
    );
  }
  return { run, lifetime, requests };
}

it("waits for real terminal output after starting and processing states", async () => {
  let polls = 0;
  const { run, requests } = await prediction("run-1", ({ method }) => {
    if (method === "POST") return { status: "starting" };
    if (++polls === 1) return { status: "processing" };
    return {
      status: "succeeded",
      output:
        polls === 2
          ? {
              text: "Actual prediction",
              images: ["https://files.example/result.png"],
            }
          : undefined,
    };
  });
  const states: string[] = [];
  const result = await run({
    input: { prompt: "Hello" },
    pollIntervalMs: 10,
    onPrediction: (prediction) => states.push(prediction.status),
  });
  expect(states).toEqual(["starting", "processing", "succeeded"]);
  expect(result.output).toEqual({
    text: "Actual prediction",
    images: ["https://files.example/result.png"],
  });
  expect(requests.map((r) => r.method)).toEqual(["POST", "GET", "GET"]);
});

it.each([
  {
    status: "failed",
    output: undefined,
    error: "The Replicate prediction failed.",
  },
  {
    status: "canceled",
    output: undefined,
    error: "The Replicate prediction was canceled.",
  },
  {
    status: "succeeded",
    output: undefined,
    error: "The prediction completed without output.",
  },
  {
    status: "succeeded",
    output: null,
    error: "The prediction completed without output.",
  },
] as const)(
  "does not treat $status metadata as model inference",
  async (terminal) => {
    const { run, requests } = await prediction("run-2", () => ({
      ...terminal,
      error: "replicate-private-token",
    }));
    await expect(run()).rejects.toThrow(terminal.error);
    expect(requests).toHaveLength(1);
  },
);

it.each([false, true])(
  "user cancellation reaches the real cancel API; rejection=%s is reported honestly",
  async (rejectCancellation) => {
    const user = new AbortController();
    const { run, requests } = await prediction("run-3", ({ path }) => {
      const cancel = path.endsWith("/cancel");
      return {
        httpStatus: cancel && rejectCancellation ? 503 : 200,
        status: cancel ? "canceled" : "starting",
      };
    });
    const operation = run({
      signal: user.signal,
      onPrediction: () => user.abort(),
    });
    await expect(operation).rejects.toMatchObject({
      name: "ReplicatePredictionInterrupted",
      cancellationRequested: !rejectCancellation,
    });
    expect(requests.map((r) => r.path)).toEqual([
      "/custom/v1/models/owner/model/predictions",
      "/custom/v1/predictions/run-3/cancel",
    ]);
  },
);

it("vault lock aborts polling and sends no further authenticated cancellation", async () => {
  const { run, requests, lifetime } = await prediction("run-4", () => ({
    status: "starting",
  }));
  await expect(run({ onPrediction: () => lifetime.abort() })).rejects.toThrow();
  expect(requests).toHaveLength(1);
});

for (const { name, id, error, revokeAt } of [
  {
    name: "revoked custody rejects late create output without polling or cancellation",
    id: "run-5",
    error: "Credential custody changed",
    revokeAt: "response",
  },
  {
    name: "rechecks custody after a progress callback before returning successful output",
    id: "run-callback",
    error: "Credential custody changed in callback",
    revokeAt: "callback",
  },
] as const) {
  it(name, async () => {
    let current = true;
    const { run, requests } = await prediction(id, () => {
      if (revokeAt === "response") current = false;
      return { status: "succeeded", output: "Must not surface" };
    });
    const check = () => {
      if (!current) throw new Error(error);
    };
    const onPrediction = () => {
      current = false;
    };
    await expect(
      run(revokeAt === "callback" ? { check, onPrediction } : { check }),
    ).rejects.toThrow(error);
    expect(requests).toHaveLength(1);
  });
}

it("aborts an in-flight poll and cancels using the still-current credential lifetime", async () => {
  const user = new AbortController();
  const { run, requests } = await prediction("run-6", ({ method, path }) => {
    if (method === "GET") {
      user.abort();
      return undefined;
    }
    return { status: path.endsWith("/cancel") ? "canceled" : "starting" };
  });
  await expect(
    run({ signal: user.signal, pollIntervalMs: 10 }),
  ).rejects.toBeInstanceOf(ReplicatePredictionInterrupted);
  expect(requests.map((r) => r.method)).toEqual(["POST", "GET", "POST"]);
  expect(requests.at(-1)?.path).toBe("/custom/v1/predictions/run-6/cancel");
});

it("bounds unfinished predictions and requests cancellation on the deadline", async () => {
  const deadline = new AbortController();
  const nativeTimeout = AbortSignal.timeout.bind(AbortSignal);
  const timeout = vi
    .spyOn(AbortSignal, "timeout")
    .mockImplementation((ms) =>
      ms === 100 ? deadline.signal : nativeTimeout(ms),
    );
  const { run, requests } = await prediction("run-7", ({ path }) => ({
    status: path.endsWith("/cancel") ? "canceled" : "processing",
  }));
  await expect(
    run({
      pollIntervalMs: 10,
      timeoutMs: 100,
      onPrediction: () => deadline.abort(),
    }),
  ).rejects.toMatchObject({ cancellationRequested: true });
  expect(requests.at(-1)?.path).toBe("/custom/v1/predictions/run-7/cancel");
  expect(timeout).toHaveBeenCalledWith(100);
  expect(requests).toHaveLength(2);
});
