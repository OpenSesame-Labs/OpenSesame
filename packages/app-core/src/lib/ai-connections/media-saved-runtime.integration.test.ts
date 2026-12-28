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
  const {
    providerId,
    status,
    configuration: { method },
  } = view;
  const { model, baseUrl: endpoint } = draft;
  return { connectionId, providerId, status, method, model, endpoint };
}
const denied = ["unauthorized", "forbidden", "empty"];
const speech = {
  family: "elevenlabs_scribe",
  model: "scribe_v2",
  providers: ["elevenlabs", "byo-ai"],
  token: SCRIBE_TOKEN,
  failures: [...denied, "echo", "malformed", "wrong-mime"],
} as const;
const prediction = {
  family: "replicate_predictions",
  model: "owner/model",
  providers: ["byo-ai", "replicate"],
  token: REPLICATE_TOKEN,
  failures: [...denied, "wrong-id"],
} as const;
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
  const http = await (spec === speech
    ? speechTlsFixture(url)
    : replicateTlsFixture(url));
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
  return vaultStore
    .getSnapshot()
    .items.some(
      (item) =>
        item.kind === "credential" &&
        item.method.type === "token" &&
        item.method.token === token,
    );
}

describe.each([speech, prediction])("$family", (spec) => {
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
    const { connectionId } = await save();
    const current = readAiConnection(connectionId);
    if (!current) throw new Error("Missing saved target");
    if (spec === speech)
      expect((await save(current, connectionId)).connectionId).toBe(
        connectionId,
      );
    const count = requests.length;
    for (const change of [
      { baseUrl: "https://other.example/v1" },
      { model: spec === speech ? "scribe_v1" : "other/model" },
      { family: "openai_chat" as const },
      { authentication: "none" as const },
    ])
      await expect(
        save({ ...current, ...change }, connectionId),
      ).rejects.toThrow();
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

it.each(speech.providers)(
  "cold-reloads sealed %s transcription through hosted inference",
  async (providerId) => {
    const { http, vault, test, save, options } = await setup(
      speech,
      providerId,
    );
    await expect(test()).resolves.toBe("Model inference verified");
    expect(readDeviceRows()).toEqual([]);
    const { connectionId: id } = await save();
    const record = loadNativeConnectorRecord(id);
    const credentials = record?.privateState.credentials;
    expect(credentials?.ai_credential_reference).toBeTruthy();
    expect(credentials).not.toHaveProperty("api_key");
    expect(readAiConnection(id)).toMatchObject({
      family: speech.family,
      apiKey: "",
    });
    expect(aiDelegationAvailable(id)).toBe(false);
    expect(aiConnectionProjection(id)).toBe("verified");
    expect(JSON.stringify(readDeviceRows())).not.toContain(speech.token);
    expect([...vault.files.values()].join(" ")).not.toContain(speech.token);
    expect(JSON.stringify(record)).not.toContain("recording.audio");
    expect(hasToken(speech.token)).toBe(true);
    await coldReload();
    const { signal, assertCurrent } = http.port;
    if (!options || !("records" in http))
      throw new Error("Missing speech fixture");
    const result = await performHostedInference(
      id,
      speechInput(options.audio),
      { fetch, signal, assertCurrent },
    );
    expect(result).toEqual({
      providerId,
      model: speech.model,
      answer: SCRIBE_TEXT,
    });
    expect(http.records).toHaveLength(3);
    for (const row of http.records) {
      expect(row.authenticated).toBe(true);
      expect(row.method).toBe("POST");
      expect(row.key).toBe(SCRIBE_TOKEN);
    }
    expect(http.records.at(-1)?.audio).toEqual(
      Buffer.from(options.audio.bytes),
    );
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
