import { afterEach, describe, expect, it, vi } from "vitest";
import { readDeviceRows } from "../device-connector-records.js";
import { bindHostedModelAuthority } from "../hosted-model-authority.js";
import { readNativeConnector } from "../native-connector-store.js";
import {
  runtimeFixture,
  sealRuntimeVault,
} from "../secret-backends/runtime.test-support.js";
import { vaultStore } from "../vault/store.js";
import { aiConnectionDraft } from "./presets.js";
import {
  REPLICATE_TOKEN,
  replicateTlsFixture,
} from "./replicate-tls.test-support.js";
import { saveAiConnection, testAiConnection } from "./runtime.js";
import {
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
