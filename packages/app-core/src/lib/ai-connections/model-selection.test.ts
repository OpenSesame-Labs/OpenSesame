import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  bindModelFixtureAuthority,
  saveModelFixture,
} from "../hosted-model.test-support.js";
import {
  type HostedModelConnection,
  bindHostedModelAuthority,
  hostedModelAuthority,
} from "../hosted-model-authority.js";
import {
  NO_MODEL_PROVIDER,
  loadModelProvider,
  saveModelProvider,
  withInference,
} from "../model-provider-record.js";
import {
  choiceFromSlug,
  choiceToSlug,
  connectedHarnessProviderIds,
  encodeModelSlug,
  inferenceSlugOptions,
  modelSlugSeams,
  voiceSlugOptions,
} from "../model-slugs.js";
import { installNativeApiTests } from "../native-api.test-support.js";
import { replicateOperationInput } from "./replicate-inference.js";

installNativeApiTests();

function optionsFor(connectedProviderIds: string[] = [], browserReady = false) {
  return inferenceSlugOptions({ browserReady, connectedProviderIds });
}

type SavedModel = Omit<
  HostedModelConnection,
  "connectionId" | "status" | "method"
>;

function savedOptions<const T extends Record<string, SavedModel>>(
  models: T,
  readById = true,
) {
  const connections = Object.entries(models).map(([connectionId, model]) => ({
    connectionId,
    ...model,
    status: "connected",
    method: "api-key",
  }));
  const release = bindHostedModelAuthority({
    fetch: vi.fn(),
    assertCurrent: vi.fn(),
    execute: vi.fn(),
    read: (id) =>
      readById
        ? (connections.find((row) => row.connectionId === id) ?? null)
        : null,
    connections: () => connections,
  });
  onTestFinished(() => {
    release();
    release(); // Repeated teardown must be harmless.
    expect(hostedModelAuthority()).toBeNull();
  });
  return optionsFor();
}

it("selects and persists an exact saved AI connection when providers and model names repeat", async () => {
  const first = "native-ai-00000000-0000-4000-8000-000000000001";
  const second = "native-ai-00000000-0000-4000-8000-000000000002";
  const shared = { providerId: "byo-ai", model: "shared-model" };
  const options = savedOptions(
    {
      [first]: {
        ...shared,
        endpoint: "https://one.example/v1",
        name: "First endpoint",
      },
      [second]: {
        ...shared,
        endpoint: "https://two.example/v1",
        name: "Second endpoint",
      },
    },
    false,
  );
  const choice = choiceFromSlug(`connection:${second}`, options);
  if (!choice) throw new Error("Missing saved BYO AI option");
  expect(choice).toMatchObject({
    connectionId: second,
    endpoint: "https://two.example/v1",
    model: "shared-model",
  });
  await saveModelProvider(withInference(NO_MODEL_PROVIDER, choice));
  expect(loadModelProvider().inference).toEqual(choice);
  expect(choiceToSlug(loadModelProvider().inference)).toBe(
    `connection:${second}`,
  );
});

it("keeps native and BYO transcription and model-specific predictions out of text inference choices while preserving conversational and legacy providers", () => {
  const excluded = {
    "native-speech-selection": {
      providerId: "elevenlabs",
      family: "elevenlabs_scribe",
      model: "scribe_v2",
      endpoint: "https://api.elevenlabs.io/v1",
    },
    "byo-speech-selection": {
      providerId: "byo-ai",
      family: "elevenlabs_scribe",
      model: "custom-speech-model",
      endpoint: "https://operator.example/speech",
    },
    "prediction-selection": {
      providerId: "replicate",
      family: "replicate_predictions",
      model: "owner/model",
      endpoint: "https://api.replicate.com/v1",
    },
    "byo-prediction-selection": {
      providerId: "byo-ai",
      family: "replicate_predictions",
      model: "owner/model",
      endpoint: "https://operator.example/predictions",
    },
  } as const;
  const included = {
    "bedrock-conversation-selection": {
      providerId: "aws-bedrock",
      family: "bedrock_converse",
      model: "conversation-model",
      endpoint: "https://bedrock-runtime.us-east-1.amazonaws.com",
    },
    "text-selection": {
      providerId: "byo-ai",
      family: "openai_responses",
      model: "custom-text-model",
      endpoint: "https://operator.example/text",
    },
    "legacy-selection": {
      providerId: "openai",
      model: "legacy-model",
      endpoint: "https://api.openai.com/v1",
    },
  } as const;
  const options = savedOptions({ ...excluded, ...included });
  expect(
    options
      .filter((option) => option.value.startsWith("connection:"))
      .map((option) => option.value),
  ).toEqual(Object.keys(included).map((id) => `connection:${id}`));
  for (const id of Object.keys(excluded))
    expect(choiceFromSlug(`connection:${id}`, options)).toBeNull();
  for (const id of Object.keys(included))
    expect(choiceFromSlug(`connection:${id}`, options)).toMatchObject({
      connectionId: id,
    });
  expect(options[0]?.label).toBe("None");
});

const user = (content: string) => ({ role: "user", content }) as const;
const request = user("Find the saved account");
const system = {
  role: "system",
  content: "Interpret this command and return structured intent.",
} as const;
it.each([{ messages: [system, request] }, { messages: [request] }])(
  "actual prediction parser rejects standard command-bar chat, not the provider's dedicated JSON operation %#",
  ({ messages }) => {
    const input = { subject: "Dedicated prediction input", iterations: 1 };
    const model = "owner/model";
    expect(() => replicateOperationInput({ model, messages })).toThrow(
      "model-specific prediction input JSON",
    );
    expect(
      replicateOperationInput({
        model,
        messages: [user(JSON.stringify(input))],
      }),
    ).toEqual(input);
  },
);

describe("model-slugs", () => {
  it("encodes provider/model", () => {
    expect(encodeModelSlug("openai", "gpt-4o")).toBe("openai/gpt-4o");
    expect(encodeModelSlug("browser", "")).toBe("browser/");
  });

  it("lists voice languages when speech is ready", () => {
    const options = voiceSlugOptions(true);
    expect(options.map((row) => row.value)).toContain("browser-speech/en-US");
    expect(voiceSlugOptions(false)).toEqual([]);
  });

  it("keeps local inference without a harness, and hosted only when connected", () => {
    const bare = optionsFor();
    expect(bare.some((row) => row.value === "ollama/llama3.2")).toBe(true);
    expect(bare.some((row) => row.choice.provider === "openai")).toBe(false);

    const withOpenAi = optionsFor(["openai"], true);
    expect(withOpenAi.some((row) => row.value === "browser/")).toBe(true);
    expect(withOpenAi.some((row) => row.value === "openai/gpt-4o")).toBe(true);
  });

  it("offers verified native Gemini models even when the legacy directory is unavailable", async () => {
    bindModelFixtureAuthority();
    await saveModelFixture("gemini");
    await saveModelFixture("openai", false);
    vi.spyOn(modelSlugSeams, "listConnections").mockRejectedValue(
      new Error("Offline"),
    );
    const ids = await connectedHarnessProviderIds();
    expect(ids).toEqual(["gemini"]);
    const options = optionsFor(ids);
    expect(options.map((row) => row.value)).toContain(
      "gemini/gemini-2.5-flash",
    );
    expect(options.map((row) => row.choice.provider)).not.toContain("openai");
  });
  it("round-trips a choice through a slug option list", () => {
    const options = optionsFor(["anthropic"]);
    const choice = choiceFromSlug("anthropic/claude-sonnet-4-5", options);
    expect(choice).not.toBeNull();
    if (choice === null) return;
    expect(choice.provider).toBe("anthropic");
    expect(choiceToSlug(choice)).toBe("anthropic/claude-sonnet-4-5");
  });
});
