import { afterEach, describe, expect, it, vi } from "vitest";
import { readDeviceRows } from "../device-connector-records.js";
import { performHostedInference } from "../hosted-inference.js";
import { bindHostedModelAuthority } from "../hosted-model-authority.js";
import {
  loadNativeConnectorRecord,
  readNativeConnector,
} from "../native-connector-store.js";
import {
  runtimeFixture,
  sealRuntimeVault,
} from "../secret-backends/runtime.test-support.js";
import { vaultStore } from "../vault/store.js";
import { aiDelegationAvailable } from "./delegation.js";
import { aiConnectionDraft } from "./presets.js";
import { aiConnectionProjection } from "./projection.js";
import {
  REPLICATE_TOKEN,
  replicateTlsFixture,
} from "./replicate-tls.test-support.js";
import {
  performSavedAiInference,
  saveAiConnection,
  testAiConnection,
} from "./runtime.js";
import { coldSavedImageVault as coldReload } from "./saved-image.test-support.js";
import {
  SCRIBE_TEXT,
  SCRIBE_TOKEN,
  ownedSpeechAudio,
  speechTlsFixture,
} from "./speech-tls.test-support.js";
import { readAiConnection } from "./store.js";
import { bindAiConnectionTransport } from "./transport.js";
import type { AiConnectionDraft } from "./types.js";

const closes: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of closes.splice(0).reverse()) await close();
  vi.restoreAllMocks();
});
function selected(connectionId: string) {
  const view = readNativeConnector(connectionId);
  const draft = readAiConnection(connectionId);
  if (!view || !draft) return null;
  const { providerId, status } = view;
  const { method } = view.configuration;
  const { model, baseUrl: endpoint } = draft;
  return { connectionId, providerId, status, method, model, endpoint };
}
const denied = ["unauthorized", "forbidden", "empty"];
const speech = {
  family: "elevenlabs_scribe",
  model: "scribe_v2",
  providers: ["elevenlabs", "byo-ai"],
  token: SCRIBE_TOKEN,
  open: speechTlsFixture,
  failures: [...denied, "echo", "malformed", "wrong-mime"],
} as const;
const prediction = {
  family: "replicate_predictions",
  model: "owner/model",
  providers: ["byo-ai", "replicate"],
  token: REPLICATE_TOKEN,
  open: replicateTlsFixture,
  failures: [...denied, "wrong-id"],
} as const;
const protocols = [speech, prediction];
const operationInput = { prompt: "Actual cold selected prediction.", steps: 3 };
const predictionInput = {
  model: prediction.model,
  messages: [
    { role: "user" as const, content: JSON.stringify(operationInput) },
  ],
};
const verificationInput = { prompt: "Transient verification only.", steps: 1 };

async function setup(
  spec: typeof speech | typeof prediction,
  providerId: string = spec.providers[0],
) {
  const vault = await runtimeFixture(sealRuntimeVault);
  closes.push(vault.close);
  const url =
    providerId === "byo-ai"
      ? "https://operator.example/custom/runtime"
      : undefined;
  const http = await spec.open(url);
  closes.push(http.close);
  const { port, baseUrl } = http;
  if ("requests" in http) http.state.pollsBeforeSuccess = 0;
  else
    port.assertEndpointAllowed = (endpoint) => {
      if (endpoint !== baseUrl) throw new Error("Unowned configured endpoint");
    };
  closes.push(bindAiConnectionTransport(port));
  closes.push(
    bindHostedModelAuthority({
      fetch,
      assertCurrent: port.assertCurrent,
      read: selected,
      connections: () =>
        readDeviceRows().flatMap(({ connectionId }) => {
          const value = selected(connectionId);
          return value ? [value] : [];
        }),
      execute: async () => {
        throw new Error("Must use selected saved AI consumer.");
      },
    }),
  );
  const { family, model, token: apiKey } = spec;
  const draft: AiConnectionDraft = {
    ...(spec === speech
      ? ({
          providerId,
          name: "Private saved Scribe",
          authentication: "api-key",
          tokenParameter: "max_tokens",
        } as const)
      : aiConnectionDraft(providerId)),
    family,
    baseUrl,
    model,
    apiKey,
  };
  const prompt = spec === speech ? undefined : verificationInput;
  const options = spec === speech ? { audio: ownedSpeechAudio() } : undefined;
  return {
    vault,
    http,
    draft,
    options,
    requests: "requests" in http ? http.requests : http.records,
    test: () => testAiConnection(draft, undefined, prompt, options),
    save: (target = draft, id?: string) =>
      saveAiConnection(target, id, prompt, options),
  };
}

function hasToken(token: string) {
  const { items } = vaultStore.getSnapshot();
  return items.some(
    (item) =>
      item.kind === "credential" &&
      item.method.type === "token" &&
      item.method.token === token,
  );
}

describe.each(protocols)("$family", (spec) => {
  it("requires explicit local input on Test/Save without inventing a prompt", async () => {
    const { draft, options, requests } = await setup(spec);
    const missing =
      spec === speech ? "explicit local audio" : "explicit model-specific";
    await expect(testAiConnection(draft)).rejects.toThrow(missing);
    await expect(saveAiConnection(draft)).rejects.toThrow(missing);
    const prompt = spec === speech ? "not speech input" : "x".repeat(32769);
    await expect(
      saveAiConnection(draft, undefined, { prompt }, options),
    ).rejects.toThrow(spec === speech ? missing : "JSON object");
    expect(requests).toEqual([]);
    expect(readDeviceRows()).toEqual([]);
  });

  it("retains a sealed key only for the exact target, model, family and authentication", async () => {
    const { save, requests } = await setup(spec);
    const { connectionId: id } = await save();
    const current = readAiConnection(id);
    if (!current) throw new Error("Missing saved target");
    if (spec === speech)
      expect((await save(current, id)).connectionId).toBe(id);
    const count = requests.length;
    for (const change of [
      { baseUrl: "https://other.example/v1" },
      { model: spec === speech ? "scribe_v1" : "other/model" },
      { family: "openai_chat" as const },
      { authentication: "none" as const },
    ])
      await expect(save({ ...current, ...change }, id)).rejects.toThrow();
    expect(requests).toHaveLength(count);
  });
  it.each(spec.failures)(
    "failed %s Test/Save never creates a verified row or credential",
    async (mode) => {
      const { http, test, save } = await setup(spec);
      http.state.mode = mode;
      const ambient = vi
        .spyOn(globalThis, "fetch")
        .mockRejectedValue(new Error("No browser fallback"));
      await expect(test()).rejects.toThrow();
      await expect(save()).rejects.toThrow();
      expect(readDeviceRows()).toEqual([]);
      expect(ambient).not.toHaveBeenCalled();
      expect(hasToken(spec.token)).toBe(false);
    },
  );
});

function speechInput(media = ownedSpeechAudio()) {
  return { model: speech.model, messages: [], media };
}

const hostedCases = protocols.flatMap((spec) =>
  spec.providers.map((providerId) => ({ spec, providerId })),
);
it.each(hostedCases)(
  "cold-reloads sealed $providerId $spec.family credentials through hosted inference",
  async ({ spec, providerId }) => {
    const { http, vault, test, save, options } = await setup(spec, providerId);
    await expect(test()).resolves.toBe("Model inference verified");
    expect(readDeviceRows()).toEqual([]);
    const { connectionId: id } = await save();
    const record = loadNativeConnectorRecord(id);
    const credentials = record?.privateState.credentials;
    expect(credentials?.ai_credential_reference).toBeTruthy();
    expect(credentials).not.toHaveProperty("api_key");
    const { family, token } = spec;
    expect(readAiConnection(id)).toMatchObject({ family, apiKey: "" });
    expect(aiDelegationAvailable(id)).toBe(false);
    // Only the speech fixture grants synchronous endpoint admission.
    expect(aiConnectionProjection(id)).toBe(
      spec === speech ? "verified" : "pending",
    );
    for (const secret of [token, verificationInput.prompt]) {
      expect(JSON.stringify(readDeviceRows())).not.toContain(secret);
      expect([...vault.files.values()].join(" ")).not.toContain(secret);
    }
    expect(JSON.stringify(record)).not.toContain("recording.audio");
    expect(hasToken(token)).toBe(true);
    await coldReload();
    const { signal, assertCurrent } = http.port;
    const input = options ? speechInput(options.audio) : predictionInput;
    const runtime = { fetch, signal, assertCurrent };
    const result = await performHostedInference(id, input, runtime);
    if ("requests" in http) {
      const text = "Independently produced prediction.";
      const asset = "https://untrusted.example/generated.png";
      const answer = JSON.stringify({ text, asset }, null, 2);
      expect(result).toMatchObject({ providerId, answer });
      const { requests } = http;
      const cycle = ["POST", "GET"];
      const methods = requests.map((row) => row.method);
      expect(methods).toEqual([...cycle, ...cycle, ...cycle]);
      expect(JSON.parse(requests.at(-2)?.body ?? "")).toEqual({
        input: operationInput,
      });
      for (const request of requests)
        expect(request.authorization).toBe(`Bearer ${REPLICATE_TOKEN}`);
      return;
    }
    if (!options) throw new Error("Missing audio");
    const { model } = speech;
    expect(result).toEqual({ providerId, model, answer: SCRIBE_TEXT });
    expect(http.records).toHaveLength(3);
    for (const row of http.records) {
      expect(row.authenticated).toBe(true);
      expect(row.method).toBe("POST");
      expect(row.key).toBe(SCRIBE_TOKEN);
    }
    const audio = Buffer.from(options.audio.bytes);
    expect(http.records.at(-1)?.audio).toEqual(audio);
    expect(aiConnectionProjection(id)).toBe("verified");
  },
);
it("does not borrow audio or transcription callbacks for a text family", async () => {
  const { save, requests } = await setup(speech);
  const { connectionId: id } = await save();
  const text = vi.fn();
  const count = requests.length;
  await expect(
    performSavedAiInference(id, speechInput(), undefined, text),
  ).rejects.toThrow("finite transcript");
  expect(text).not.toHaveBeenCalled();
  expect(requests).toHaveLength(count);
});
it.each(["guest", "wrong vault", "second step"])(
  "does not project a saved speech proof into %s ownership",
  async (state) => {
    const { save, requests } = await setup(speech);
    const { connectionId: id } = await save();
    const snapshot = vaultStore.getSnapshot();
    vi.spyOn(vaultStore, "getSnapshot").mockReturnValue({
      ...snapshot,
      guest: state === "guest",
      tomb: state === "wrong vault" ? "other-vault" : snapshot.tomb,
      awaitingSecondStep: state === "second step",
    });
    expect(aiConnectionProjection(id)).toBe("pending");
    const count = requests.length;
    await expect(performSavedAiInference(id, speechInput())).rejects.toThrow();
    expect(requests).toHaveLength(count);
  },
);

it.each(["vault", "caller", "lease", "terminal"])(
  "fences %s withdrawal before prediction body settlement",
  async (state) => {
    const { save, http } = await setup(prediction);
    if (!("requests" in http)) throw new Error("Missing prediction fixture");
    const { connectionId: id } = await save();
    const caller = new AbortController();
    const { signal } = caller;
    const output = vi.fn();
    const { requests } = http;
    const count = requests.length;
    const terminal = state === "terminal";
    if (terminal) http.state.onTerminal = () => caller.abort();
    else http.state.mode = "held";
    const runtime = { signal, assertCurrent: () => signal.throwIfAborted() };
    const result = expect(
      performSavedAiInference(id, predictionInput, runtime, output),
    ).rejects.toThrow();
    if (!terminal) {
      await http.held;
      expect(requests).toHaveLength(count + 2);
      if (state === "vault") vaultStore.lock();
      else if (state === "lease") http.abort.abort();
      else caller.abort();
    }
    await result;

    if (terminal)
      expect(requests.some((row) => row.path.endsWith("/cancel"))).toBe(false);
    else {
      await vi.waitFor(() =>
        expect(requests.at(-1)).toMatchObject({ closed: true, ended: false }),
      );
      expect(requests).toHaveLength(count + 2);
    }
    expect(output).not.toHaveBeenCalled();
  },
);
