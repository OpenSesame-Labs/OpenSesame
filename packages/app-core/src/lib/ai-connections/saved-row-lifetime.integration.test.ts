import { once } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
import { removeDeviceConfigurationDurable } from "../device-connector-records.js";
import {
  loadNativeConnectorRecord,
  updateNativeConnector,
} from "../native-connector-store.js";
import { runtimeFixture } from "../secret-backends/runtime.test-support.js";
import { itemText } from "../vault/item-departure.js";
import { vaultStore } from "../vault/store.js";
import {
  deleteAiConnection,
  performSavedAiInference,
  saveAiConnection,
  testAiConnection,
} from "./runtime.js";
import {
  SCRIBE_TEXT,
  SCRIBE_TOKEN,
  ownedSpeechAudio,
  speechTlsFixture,
} from "./speech-tls.test-support.js";
import { AI_CONNECTION_CLASSIFICATION } from "./store.js";
import { bindAiConnectionTransport } from "./transport.js";
import type { AiConnectionDraft } from "./types.js";

const closes: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closes.splice(0).reverse()) await close();
  vi.restoreAllMocks();
});
/** Zero prefetch: a second pull proves the real consumer is awaiting more TLS bytes. */
function observePendingRead(response: Response, pending: () => void) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Expected actual TLS response body");
  let reads = 0;
  const body = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        const next = reader.read();
        reads += 1;
        if (reads === 2) pending();
        try {
          const result = await next;
          if (result.done) {
            controller.close();
            reader.releaseLock();
          } else controller.enqueue(result.value);
        } catch (error) {
          controller.error(error);
          reader.releaseLock();
        }
      },
      async cancel(reason) {
        await reader.cancel(reason);
        reader.releaseLock();
      },
    },
    { highWaterMark: 0 },
  );
  return new Response(body, {
    status: response.status,
    headers: response.headers,
  });
}
async function setup(subject: "row" | "custody" = "row") {
  const vault = await runtimeFixture();
  closes.push(vault.close);
  const http = await speechTlsFixture();
  closes.push(http.close);
  let pendingRead = () => {};
  const bodyPending = new Promise<void>((resolve) => {
    pendingRead = resolve;
  });
  const port =
    subject === "custody"
      ? http.port
      : {
          ...http.port,
          async fetch(input: string | URL, init?: RequestInit) {
            const held = http.state.mode === "held";
            const response = await http.port.fetch(input, init);
            return held ? observePendingRead(response, pendingRead) : response;
          },
        };
  const capture = vi.fn(() => port);
  const release = bindAiConnectionTransport({ ...port, capture });
  closes.push(async () => release());
  const ambient = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
    throw new Error("No ambient fetch authority");
  });
  const draft: AiConnectionDraft = {
    providerId: "elevenlabs",
    name:
      subject === "custody" ? "Owned saved custody" : "Owned saved-row Scribe",
    family: "elevenlabs_scribe",
    baseUrl: http.baseUrl,
    model: "scribe_v2",
    authentication: "api-key",
    apiKey: SCRIBE_TOKEN,
    tokenParameter: "max_tokens",
  };
  const view = await saveAiConnection(draft, undefined, undefined, {
    audio: ownedSpeechAudio(),
  });
  const input = { model: draft.model, messages: [], media: ownedSpeechAudio() };
  return { http, draft, view, input, capture, ambient, bodyPending };
}
type Fixture = Awaited<ReturnType<typeof setup>>;
type Workflow = "inference" | "test" | "save";
function workflow(f: Fixture, kind: Workflow) {
  if (kind === "inference")
    return performSavedAiInference(f.view.connectionId, f.input);
  const run = kind === "test" ? testAiConnection : saveAiConnection;
  return run({ ...f.draft, apiKey: "" }, f.view.connectionId, undefined, {
    audio: ownedSpeechAudio(),
  });
}

async function holdResponse(
  f: Fixture,
  run: () => ReturnType<typeof workflow>,
) {
  f.http.state.mode = "held";
  const result = run().then(
    () => "accepted",
    () => "refused",
  );
  await f.http.held;
  await f.bodyPending;
  return { result };
}

async function expectClosed(f: Fixture, result: Promise<string>) {
  expect(await result).toBe("refused");
  const response = f.http.state.heldResponse;
  if (!response) throw new Error("Missing held Scribe response");
  if (!f.http.records[1]?.closed)
    await once(response, "close", { signal: AbortSignal.timeout(1000) });
  expect(f.http.records[1]?.closed).toBe(true);
  expect(f.http.records[1]?.ended).toBe(false);
}

async function edit(id: string) {
  const row = loadNativeConnectorRecord(id);
  if (!row) throw new Error("Missing exact saved Scribe row");
  await updateNativeConnector(
    id,
    { revision: row.revision, fingerprint: row.configuration.fingerprint },
    AI_CONNECTION_CLASSIFICATION,
    (current) => ({
      ...current,
      configuration: {
        ...current.configuration,
        displayName: "Edited saved connection",
      },
    }),
  );
}
it.each([
  ["inference", "remove"],
  ["inference", "edit"],
  ["test", "remove"],
  ["test", "edit"],
  ["save", "remove"],
  ["save", "edit"],
] as const)(
  "closes the actual saved Scribe %s response immediately when its exact row is %s",
  async (kind, change) => {
    const f = await setup();
    const count = f.capture.mock.calls.length;
    const { result } = await holdResponse(f, () => workflow(f, kind));
    expect(f.capture).toHaveBeenCalledTimes(count + 1);
    if (change === "remove") await deleteAiConnection(f.view.connectionId);
    else await edit(f.view.connectionId);
    await expectClosed(f, result);
    f.http.release();
    expect(f.http.records).toHaveLength(2);
    expect(f.capture).toHaveBeenCalledTimes(count + 1);
    expect(f.ambient).not.toHaveBeenCalled();
  },
);

it.each(["inference", "test", "save"] as const)(
  "unrelated row changes leave original saved Scribe %s useful and preserve its own save publication",
  async (kind) => {
    const f = await setup();
    const unrelated = await saveAiConnection(
      { ...f.draft, name: "Another original row" },
      undefined,
      undefined,
      { audio: ownedSpeechAudio() },
    );
    const count = f.capture.mock.calls.length;
    f.http.state.mode = "held";
    const result = workflow(f, kind);
    void result.catch(() => undefined);
    await f.http.held;
    await f.bodyPending;
    await edit(unrelated.connectionId);
    await deleteAiConnection(unrelated.connectionId);
    expect(f.http.records.at(-1)).toMatchObject({
      closed: false,
      ended: false,
    });
    f.http.release();
    const output = await result;
    if (kind === "inference")
      expect(output).toMatchObject({ answer: SCRIBE_TEXT });
    else if (kind === "test") expect(output).toBe("Model inference verified");
    else
      expect(output).toMatchObject({
        connectionId: f.view.connectionId,
        status: "connected",
      });
    expect(f.capture).toHaveBeenCalledTimes(count + 1);
    expect(f.ambient).not.toHaveBeenCalled();
  },
);

it.each(["caller", "vault", "route"] as const)(
  "keeps the existing %s physical-close boundary on saved Scribe",
  async (change) => {
    const f = await setup();
    const caller = new AbortController();
    const { result } = await holdResponse(f, () =>
      performSavedAiInference(f.view.connectionId, f.input, {
        signal: caller.signal,
        assertCurrent: () => caller.signal.throwIfAborted(),
      }),
    );
    if (change === "caller") caller.abort();
    else if (change === "vault") vaultStore.lock();
    else f.http.abort.abort();
    await expectClosed(f, result);
    expect(f.ambient).not.toHaveBeenCalled();
  },
);

it("physical deletion of an exact committed row has the same withdrawal semantics", async () => {
  const f = await setup();
  const { result } = await holdResponse(f, () => workflow(f, "inference"));
  await removeDeviceConfigurationDurable(f.view.connectionId);
  await expectClosed(f, result);
});

// Custody tests use the original TLS response, without wrapping its body reader.
async function heldCustody() {
  const f = await setup("custody");
  const token = vaultStore
    .getSnapshot()
    .items.find((item) => item.kind === "credential");
  if (token?.kind !== "credential" || token.method.type !== "token")
    throw new Error("Expected actual saved token");
  expect(token.method.token).toBe(SCRIBE_TOKEN);
  const count = f.capture.mock.calls.length;
  f.http.state.mode = "held";
  const result = performSavedAiInference(f.view.connectionId, f.input);
  void result.catch(() => undefined);
  await f.http.held;
  expect(f.capture).toHaveBeenCalledTimes(count + 1);
  return { ...f, token, result };
}

it("unchanged saved Scribe custody consumes a held actual TLS transcript with one original route and no ambient fetch", async () => {
  const f = await heldCustody();
  f.http.release();
  await expect(f.result).resolves.toMatchObject({ answer: SCRIBE_TEXT });
  f.http.state.mode = "complete";
  await expect(
    performSavedAiInference(f.view.connectionId, f.input),
  ).resolves.toMatchObject({ answer: SCRIBE_TEXT });
  expect(f.http.records).toHaveLength(3);
  expect(f.ambient).not.toHaveBeenCalled();
});
it.each(["edit", "trash", "delete", "withdraw", "forget"])(
  "actual saved Scribe token %s during a held response prevents the old transcript and all later authentication",
  async (change) => {
    const f = await heldCustody();
    const result = expect(f.result).rejects.toThrow();
    if (change === "edit") {
      if (f.token.method.type !== "token")
        throw new Error("Expected valid Token method");
      await vaultStore.saveItem({
        ...f.token,
        method: { ...f.token.method, token: "edited-unverified-token" },
      });
    } else if (change === "trash") await vaultStore.trashItem(f.token.id);
    else if (change === "delete") {
      await vaultStore.trashItem(f.token.id);
      await vaultStore.purgeItem(f.token.id);
    } else if (change === "withdraw")
      await vaultStore.withdrawItems({
        items: { [f.token.id]: itemText(f.token) },
        folderIds: [],
      });
    else await deleteAiConnection(f.view.connectionId);
    f.http.release();
    await result;
    const dispatched = f.http.records.length;
    await expect(
      performSavedAiInference(f.view.connectionId, f.input),
    ).rejects.toThrow();
    expect(f.http.records).toHaveLength(dispatched);
    expect(f.ambient).not.toHaveBeenCalled();
  },
);
