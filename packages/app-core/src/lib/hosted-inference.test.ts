import type { BoundaryValue } from "@opensesame/os-domain";
import { fakeSupportPageContext } from "@opensesame/support-agent";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deferred } from "./__tests__/deferred.js";
import {
  deliveredModels,
  modelExchange,
  performHostedInference,
  performInference,
  sendModelOperation,
} from "./hosted-inference.js";
import {
  MODEL_TEST_SECRET,
  modelMemoryBackend,
  saveModelFixture,
} from "./hosted-model.test-support.js";
import {
  type HostedModelProvider,
  hostedModelRequest,
} from "./hosted-model-protocol.js";
import { modelProviderRecord, savedModelRequests } from "./model-provider.js";
import {
  readNativeConnector,
  updateNativeConnector,
} from "./native-connector-store.js";
import { createSavedModelSupportAgent } from "./saved-model-agent.js";

afterEach(() => vi.restoreAllMocks());
const input = {
  model: "chosen-model",
  messages: [{ role: "user" as const, content: "Where is lock?" }],
};
const completion = (content: string) => ({
  choices: [{ message: { content } }],
});
const chat = {
  header: "authorization",
  credential: `Bearer ${MODEL_TEST_SECRET}`,
  reply: completion("Lock is in the sidebar."),
};
const contracts = [
  {
    provider: "anthropic",
    url: "https://api.anthropic.com/v1/messages",
    header: "x-api-key",
    credential: MODEL_TEST_SECRET,
    reply: {
      type: "message",
      content: [{ type: "text", text: "Lock is in the sidebar." }],
    },
  },
  {
    provider: "openai",
    url: "https://api.openai.com/v1/chat/completions",
    ...chat,
  },
  {
    provider: "openrouter",
    url: "https://openrouter.ai/api/v1/chat/completions",
    ...chat,
  },
  {
    provider: "huggingface",
    url: "https://router.huggingface.co/v1/chat/completions",
    ...chat,
  },
  {
    provider: "gemini",
    url: "https://generativelanguage.googleapis.com/v1beta/models/chosen-model:generateContent",
    header: "x-goog-api-key",
    credential: MODEL_TEST_SECRET,
    reply: {
      candidates: [
        { content: { parts: [{ text: "Lock is in the sidebar." }] } },
      ],
    },
  },
] satisfies {
  provider: HostedModelProvider;
  url: string;
  header: string;
  credential: string;
  reply: BoundaryValue;
}[];
function modelTransport(fetch = vi.fn<typeof globalThis.fetch>()) {
  return { fetch, assertCurrent() {} };
}
function runtimeFor(fetch: ReturnType<typeof modelTransport>["fetch"]) {
  return { ...modelTransport(fetch), signal: new AbortController().signal };
}
describe("awaited hosted inference", () => {
  beforeEach(modelMemoryBackend);
  it.each(contracts)(
    "executes $provider's real protocol and returns only the decoded answer",
    async (contract) => {
      const id = await saveModelFixture(contract.provider);
      const fetch = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
        const headers = new Headers(init?.headers);
        expect(headers.get(contract.header)).toBe(contract.credential);
        expect(JSON.stringify(init?.body)).not.toContain(MODEL_TEST_SECRET);
        expect(String(init?.body)).toContain("Where is lock?");
        expect(init).toMatchObject({
          method: "POST",
          redirect: "error",
          credentials: "omit",
          mode: "cors",
        });
        if (contract.provider === "anthropic") {
          expect(headers.get("anthropic-version")).toBe("2023-06-01");
          expect(headers.get("anthropic-dangerous-direct-browser-access")).toBe(
            "true",
          );
        }
        return Response.json(contract.reply);
      });
      const result = await performHostedInference(id, input, runtimeFor(fetch));
      expect(String(fetch.mock.calls[0]?.[0])).toBe(contract.url);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(result).toEqual({
        providerId: contract.provider,
        model: "chosen-model",
        answer: "Lock is in the sidebar.",
      });
      expect(JSON.stringify(result)).not.toContain(MODEL_TEST_SECRET);
    },
  );
  it("waits for the actual response instead of accepting delivery", async () => {
    const id = await saveModelFixture("openai");
    const started = deferred();
    const response = deferred<Response>();
    const fetch = vi.fn<typeof globalThis.fetch>(() => {
      started.resolve();
      return response.promise;
    });
    const done = vi.fn();
    const result = performHostedInference(id, input, runtimeFor(fetch)).then(
      done,
    );
    await started.promise;
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(done).not.toHaveBeenCalled();
    response.resolve(Response.json(completion("Actual answer")));
    await result;
    expect(done).toHaveBeenCalledWith({
      providerId: "openai",
      model: "chosen-model",
      answer: "Actual answer",
    });
  });
  it.each([
    {},
    {
      error: { message: "Bad key" },
      choices: [{ message: { content: "Bogus success" } }],
    },
    { error: { message: MODEL_TEST_SECRET } },
    completion(MODEL_TEST_SECRET),
  ])(
    "refuses malformed, provider-error, and reflected-credential responses",
    async (reply) => {
      const id = await saveModelFixture("openai");
      const fetch = vi.fn<typeof globalThis.fetch>(async () =>
        Response.json(reply),
      );
      await expect(
        performHostedInference(id, input, runtimeFor(fetch)),
      ).rejects.toThrow();
    },
  );
  it("refuses configured-only, disabled, unsupported, and already-aborted models without network", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const runtime = runtimeFor(fetch);
    const pending = await saveModelFixture("openai", false);
    await expect(
      performHostedInference(pending, input, runtime),
    ).rejects.toThrow("Verify");
    const unsupported = await saveModelFixture("azure-openai");
    await expect(
      performHostedInference(unsupported, input, runtime),
    ).rejects.toThrow("supported");
    await expect(
      performHostedInference(pending, input, {
        ...runtime,
        assertCurrent() {
          throw new Error("Disabled");
        },
      }),
    ).rejects.toThrow("Disabled");
    await expect(
      performHostedInference(pending, input, {
        ...runtime,
        signal: AbortSignal.abort(),
      }),
    ).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("rejects a response when the saved connection changes during inference", async () => {
    const id = await saveModelFixture("openai");
    const fetch = vi.fn<typeof globalThis.fetch>(async () => {
      const view = readNativeConnector(id);
      if (!view) throw new Error("Missing fixture");
      await updateNativeConnector(
        id,
        { revision: view.revision, fingerprint: view.fingerprint },
        { publicParameters: [], privateCredentials: ["api_key"] },
        (current) => ({
          ...current,
          configuration: {
            ...current.configuration,
            displayName: "Changed model",
          },
        }),
      );
      return Response.json(completion("Late answer"));
    });
    await expect(
      performHostedInference(id, input, runtimeFor(fetch)),
    ).rejects.toThrow("changed");
  });
  it("refuses prompts containing the saved credential before sending", async () => {
    const id = await saveModelFixture("openai");
    const fetch = vi.fn<typeof globalThis.fetch>();
    await expect(
      performHostedInference(
        id,
        { ...input, messages: [{ role: "user", content: MODEL_TEST_SECRET }] },
        runtimeFor(fetch),
      ),
    ).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("rejects late answers after the capability lease is revoked", async () => {
    const id = await saveModelFixture("openai");
    let active = true;
    const runtime = {
      fetch: vi.fn<typeof globalThis.fetch>(async () => {
        active = false;
        return Response.json(completion("Late answer"));
      }),
      signal: new AbortController().signal,
      assertCurrent() {
        if (!active) throw new Error("Lease revoked");
      },
    };
    await expect(performHostedInference(id, input, runtime)).rejects.toThrow();
  });
  it("rejects Gemini path injection and bounds model input before sending", () => {
    expect(() =>
      hostedModelRequest("gemini", { ...input, model: "../other" }),
    ).toThrow();
    expect(() =>
      hostedModelRequest("openai", { ...input, maxOutputTokens: 99999 }),
    ).toThrow();
    expect(() =>
      hostedModelRequest("openai", {
        ...input,
        messages: [{ role: "user", content: "a".repeat(9000) }],
      }),
    ).toThrow();
  });
});

const record = modelProviderRecord({
  kind: "hosted",
  provider: "openai",
  endpoint: "https://unused.example",
  model: "gpt-4o",
});
const request = {
  question: "Where is lock? Email person@example.com, token=private-token",
  history: [{ role: "user" as const, text: "private history" }],
  context: fakeSupportPageContext(),
};
const runOptions = () => ({ signal: new AbortController().signal });

describe("saved model support", () => {
  beforeEach(modelMemoryBackend);
  it("sends the redacted original question to only the selected model and returns its actual answer", async () => {
    await saveModelFixture("openai");
    await saveModelFixture("anthropic");
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json(completion("Click Lock in the sidebar.")),
    );
    const agent = createSavedModelSupportAgent(modelTransport(fetch), record);
    expect(agent).not.toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    expect(await agent?.availability()).toEqual({ kind: "ready" });
    expect(fetch).not.toHaveBeenCalled();
    const turn = await agent?.run(request, runOptions());
    expect(turn?.answer).toBe("Click Lock in the sidebar.");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(String(fetch.mock.calls[0]?.[0])).toBe(
      "https://api.openai.com/v1/chat/completions",
    );
    const body = String(fetch.mock.calls[0]?.[1]?.body);
    expect(body).toContain("Where is lock?");
    expect(body).toContain("[redacted address]");
    for (const privateValue of [
      MODEL_TEST_SECRET,
      "person@example.com",
      "private-token",
      "private history",
    ])
      expect(body).not.toContain(privateValue);
  });
  it("requires an explicitly supplied capability transport and exactly one verified selection", async () => {
    const transport = modelTransport();
    expect(createSavedModelSupportAgent(transport, record)).toBeNull();
    await saveModelFixture("openai");
    expect(createSavedModelSupportAgent(undefined, record)).toBeNull();
    await saveModelFixture("openai", true, "second-openai");
    expect(createSavedModelSupportAgent(transport, record)).toBeNull();
    expect(transport.fetch).not.toHaveBeenCalled();
  });
  it("refuses unsupported selections and mismatched saved connection identities before HTTP", async () => {
    await saveModelFixture("openai");
    const transport = modelTransport();
    const choices = [
      { ...record.inference, provider: "unsupported-provider" },
      { ...record.inference, connectionId: "different-connection" },
      { ...record.inference, model: "" },
    ];
    for (const inference of choices)
      expect(
        createSavedModelSupportAgent(transport, { ...record, inference }),
      ).toBeNull();
    expect(transport.fetch).not.toHaveBeenCalled();
  });
  it("aborts in-flight requests on destroy and rejects later runs", async () => {
    await saveModelFixture("openai");
    const fetch = vi.fn<typeof globalThis.fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => reject(new Error("Cancelled")),
            { once: true },
          );
        }),
    );
    const agent = createSavedModelSupportAgent(modelTransport(fetch), record);
    if (!agent) throw new Error("Missing fixture agent");
    const run = () => agent.run(request, runOptions());
    const running = run();
    agent.destroy();
    await expect(running).rejects.toMatchObject({ code: "AGENT_ABORTED" });
    await expect(run()).rejects.toMatchObject({ code: "AGENT_ABORTED" });
  });
  it("reports an error instead of a canned acceptance when the provider fails", async () => {
    await saveModelFixture("openai");
    const error = { message: MODEL_TEST_SECRET };
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({ error }, { status: 429 }),
    );
    const agent = createSavedModelSupportAgent(modelTransport(fetch), record);
    await expect(agent?.run(request, runOptions())).rejects.toMatchObject({
      code: "AGENT_PROTOCOL_ERROR",
    });
  });
});

describe("synchronous model compatibility", () => {
  it("refuses execution and never reports delivery, even for a populated operation", () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    const operation = {
      ok: true as const,
      providerId: "anthropic",
      operation: "inference",
      action: { model: "claude" },
      secrets: { credential: "secret-key" },
    };
    expect(modelExchange("anthropic")).toEqual({
      ok: false,
      providerId: "anthropic",
    });
    expect(performInference("anthropic").ok).toBe(false);
    expect(sendModelOperation(operation).ok).toBe(false);
    expect(savedModelRequests([operation]).map((row) => row.ok)).toEqual([
      false,
    ]);
    expect(fetch).not.toHaveBeenCalled();
    expect(deliveredModels()).toEqual([]);
  });
});
