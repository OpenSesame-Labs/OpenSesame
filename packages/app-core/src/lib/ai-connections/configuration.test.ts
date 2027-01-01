import type { BoundaryObject } from "@opensesame/os-domain";
import { describe, expect, it } from "vitest";
import { hostedModelRequest } from "../hosted-model-protocol.js";
import { aiConnectionBinding, validateAiConnection } from "./configuration.js";
import { inferAiConnection } from "./inference.js";
import {
  aiConnectionDraft,
  aiConnectionFamilies,
  aiConnectionPreset,
} from "./presets.js";
import {
  aiConnectionHeaders,
  aiInferenceAnswer,
  aiInferenceRequest,
} from "./protocol.js";
import { ownedSpeechAudio } from "./speech-tls.test-support.js";
import { readAiTextStream } from "./stream.js";
import type { AiConnectionDraft } from "./types.js";

const draft = () => ({
  ...aiConnectionDraft("byo-ai"),
  baseUrl: "https://models.example/mount/v1",
  model: "model-v1",
  apiKey: "secret-key",
});

const azure = () => ({
  ...draft(),
  model: "deployment-01",
  azure: { api: "v1", credential: "api-key" } as const,
});
describe("Azure public target configuration and credential binding", () => {
  it("preserves literal legacy binding bytes and omits Azure from generic drafts", () => {
    const validated = validateAiConnection(draft());
    expect(validated).not.toHaveProperty("azure");
    expect(aiConnectionBinding(validated)).toBe(
      '["byo-ai","openai_chat","https://models.example/mount/v1","model-v1","api-key","max_completion_tokens"]',
    );
  });
  it("binds the exact canonical Azure suffix independently of object property order", () => {
    const validated = validateAiConnection(azure());
    const binding = aiConnectionBinding(validated);
    expect(binding).toBe(
      '["byo-ai","openai_chat","https://models.example/mount/v1","deployment-01","api-key","max_completion_tokens",["azure-openai","v1",null,"api-key"]]',
    );
    expect(
      aiConnectionBinding({
        ...validated,
        azure: { credential: "api-key", api: "v1" },
      }),
    ).toBe(binding);
    const targets = [
      { api: "v1", credential: "entra-token" },
      { api: "dated-chat", apiVersion: "2024-06-01", credential: "api-key" },
      { api: "dated-chat", apiVersion: "2024-10-21", credential: "api-key" },
    ] as const;
    const distinct = targets.map((target) =>
      aiConnectionBinding(validateAiConnection({ ...azure(), azure: target })),
    );
    expect(new Set([binding, ...distinct]).size).toBe(4);
    expect(distinct[1]).toBe(
      '["byo-ai","openai_chat","https://models.example/mount/v1","deployment-01","api-key","max_completion_tokens",["azure-openai","dated-chat","2024-06-01","api-key"]]',
    );
  });
  it.each(["api-key", "entra-token"] as const)(
    "validates a blank public %s field without resolving its credential",
    (credential) => {
      const value = {
        ...azure(),
        apiKey: "",
        azure: { api: "v1", credential },
      };
      expect(validateAiConnection(value, false).apiKey).toBe("");
      expect(() => validateAiConnection(value)).toThrow(/Enter an API key/);
    },
  );
  const v1 = { api: "v1", credential: "api-key" };
  const dated = { api: "dated-chat", credential: "api-key" };
  const apiVersion = "2024-06-01";
  const invalid: [string, BoundaryObject][] = [
    ["foreign OpenAI partner", { providerId: "openai" }],
    ["foreign Anthropic partner", { providerId: "anthropic" }],
    ["foreign Gemini partner", { providerId: "gemini" }],
    ["foreign protocol", { family: "anthropic_messages" }],
    ["no authentication", { authentication: "none" }],
    ["deployment route", { model: "deployment/other" }],
    ["extra target key", { azure: { ...v1, token: "secret-key" } }],
    ["missing credential kind", { azure: { api: "v1" } }],
    ["missing dated version", { azure: dated }],
    ["v1 dated version", { azure: { ...v1, apiVersion } }],
    [
      "dated Responses",
      { family: "openai_responses", azure: { ...dated, apiVersion } },
    ],
    ["secret name", { name: "secret-key" }],
    ["secret endpoint", { baseUrl: "https://models.example/secret-key" }],
    ["secret deployment", { model: "secret-key" }],
    [
      "secret target version",
      { azure: { ...dated, apiVersion: "secret-key" } },
    ],
  ];
  it.each(invalid)(
    "refuses %s without echoing private input",
    (_name, patch) => {
      const value = { ...azure(), ...patch };
      expect(() => validateAiConnection(value)).toThrow();
      try {
        validateAiConnection(value);
      } catch (error) {
        expect(String(error)).not.toContain("secret-key");
      }
    },
  );
});
describe("common AI configuration", () => {
  it.each([
    "https://secret:password@models.example/v1",
    "https://models.example/v1?key=secret",
    "https://models.example/v1#secret",
    "http://models.example/v1",
    "https://models.example/%2e%2e/other",
    "https://models.example/v1\\other",
  ])("refuses unsafe endpoint %s", (baseUrl) => {
    expect(() => validateAiConnection({ ...draft(), baseUrl })).toThrow();
  });
  it("derives partner families and endpoints from the existing catalog", () => {
    expect(aiConnectionPreset("anthropic")).toMatchObject({
      family: "anthropic_messages",
      baseUrl: "https://api.anthropic.com/v1",
    });
    expect(aiConnectionPreset("gemini")).toMatchObject({
      family: "gemini_generate_content",
    });
    expect(aiConnectionPreset("groq")).toMatchObject({
      family: "openai_chat",
      baseUrl: "https://api.groq.com/openai/v1",
    });
    expect(aiConnectionPreset("replicate")).toMatchObject({
      family: "replicate_predictions",
      baseUrl: "https://api.replicate.com/v1",
    });
    expect(() =>
      validateAiConnection({
        ...draft(),
        providerId: "anthropic",
        family: "openai_chat",
      }),
    ).toThrow(/protocol supported/);
  });
  it("does not let a Gemini model become a route or public fields disclose the API key", () => {
    expect(() =>
      validateAiConnection({
        ...draft(),
        family: "gemini_generate_content",
        model: "../other",
      }),
    ).toThrow();
    expect(() =>
      validateAiConnection({ ...draft(), name: "secret-key" }),
    ).toThrow(/public connection/);
  });
});

const speechDraft: AiConnectionDraft = {
  providerId: "elevenlabs",
  name: "Local transcription",
  family: "elevenlabs_scribe",
  baseUrl: "https://api.elevenlabs.io/v1",
  model: "scribe_v2",
  authentication: "api-key",
  apiKey: "owned-scribe-configuration-key",
  tokenParameter: "max_tokens",
};
it.each(["elevenlabs", "byo-ai"])(
  "validates public %s speech through the single shared preset catalog",
  (providerId) => {
    const connection = { ...speechDraft, providerId };
    expect(validateAiConnection(connection)).toEqual(connection);
    expect(aiConnectionPreset("elevenlabs")).toMatchObject({
      family: "elevenlabs_scribe",
      baseUrl: "https://api.elevenlabs.io/v1",
    });
    expect(aiConnectionFamilies("byo-ai").map((family) => family.id)).toContain(
      "elevenlabs_scribe",
    );
    const blank = { ...connection, apiKey: "" };
    expect(validateAiConnection(blank, false).apiKey).toBe("");
    expect(() => validateAiConnection(blank)).toThrow();
  },
);
it.each([
  ["providerId", "openai"],
  ["family", "openai_chat"],
  ["model", "owner/model"],
  ["authentication", "none"],
  ["apiKey", "private\r\nheader"],
  ["baseUrl", "https://user:password@unowned.example/v1"],
  ["baseUrl", "https://unowned.example/v1?key=secret"],
])("rejects incompatible speech configuration field %s", (field, value) => {
  expect(() =>
    validateAiConnection({ ...speechDraft, [field]: value }),
  ).toThrow();
});
it.each([
  { azure: { api: "v1", credential: "api-key" } },
  {
    vertex: {
      project: "project",
      location: "us-central1",
      credential: "service-account",
    },
  },
  { bedrock: { region: "us-east-1", credential: "sigv4" } },
])("does not borrow another protocol's credential format %#", (other) => {
  expect(() => validateAiConnection({ ...speechDraft, ...other })).toThrow();
});
it("binds endpoint/model/family/auth to the existing credential reference", () => {
  const binding = aiConnectionBinding(speechDraft);
  for (const change of [
    { baseUrl: "https://other.example/v1" },
    { model: "scribe_v1" },
    { family: "openai_chat" as const },
    { authentication: "none" as const },
  ])
    expect(aiConnectionBinding({ ...speechDraft, ...change })).not.toBe(
      binding,
    );
});
it("never sends audio through generic chat/header/answer/SSE or text provider parsing", async () => {
  const input = {
    model: speechDraft.model,
    messages: [],
    media: ownedSpeechAudio(),
  };
  expect(() => aiConnectionHeaders(speechDraft)).toThrow("multipart");
  expect(() => aiInferenceRequest(speechDraft, input)).toThrow("finite");
  expect(() => aiInferenceAnswer(speechDraft.family, {})).toThrow("finite");
  expect(() => hostedModelRequest("openai", input)).toThrow();
  const response = new Response("data: [DONE]\n\n", {
    headers: { "content-type": "text/event-stream" },
  });
  await expect(
    readAiTextStream(
      response,
      speechDraft.family,
      () => {},
      () => {},
      new AbortController().signal,
    ),
  ).rejects.toThrow("finite");
  expect(response.body?.locked).toBe(false);
  await response.body?.cancel();
});
const speechInput = (model = "scribe_v2") => ({
  model,
  messages: [],
  media: ownedSpeechAudio(),
});
it.each([
  speechInput("scribe_v1"),
  {
    ...speechInput(),
    messages: [{ role: "user" as const, content: "invent a prompt" }],
  },
  { ...speechInput(), maxOutputTokens: 16 },
  { model: "scribe_v2", messages: [] },
])(
  "rejects mismatched or non-audio operation input before HTTP %#",
  async (input) => {
    await expect(
      inferAiConnection(
        speechDraft,
        input,
        {
          signal: new AbortController().signal,
          assertCurrent() {},
          fetch: () => {
            throw new Error("Must not dispatch");
          },
        },
        () => {},
      ),
    ).rejects.toMatchObject({ code: "configuration" });
  },
);
