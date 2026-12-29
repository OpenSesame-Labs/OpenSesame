import { once } from "node:events";
import type { ServerResponse } from "node:http";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import type { HostedModelInput } from "../hosted-model-protocol.js";
import { gcpKeyFile, installGcpKey } from "../native-gcp.test-support.js";
import {
  BEDROCK_CREDENTIAL,
  bedrockFixture,
} from "./bedrock-http.test-support.js";
import { inferBedrockAi } from "./bedrock-inference.js";
import {
  type BedrockAiDraft,
  BedrockAiTargetSchema,
} from "./bedrock-target.js";
import { aiConnectionDraft } from "./presets.js";
import {
  aiConnectionHeaders,
  aiInferenceAnswer,
  aiInferenceRequest,
} from "./protocol.js";
import { readAiTextStream } from "./stream.js";
import type { AiConnectionDraft } from "./types.js";
import { TOKEN, vertexFixture } from "./vertex-http.test-support.js";
import { inferVertexAi } from "./vertex-inference.js";
import {
  type VertexAiDraft,
  VertexAiTargetSchema,
  vertexConnectionTarget,
  vertexResourceBase,
} from "./vertex-target.js";

installGcpKey();
afterEach(() => vi.restoreAllMocks());

type Http = Awaited<ReturnType<typeof vertexFixture | typeof bedrockFixture>>;
function question(
  model: string,
  system = "Stay concise.",
  user = "Actual question.",
  maxOutputTokens = 32,
) {
  return {
    model,
    messages: [
      { role: "system" as const, content: system },
      { role: "user" as const, content: user },
    ],
    maxOutputTokens,
  };
}
function inference<D extends { model: string }>(
  http: Http,
  draft: D,
  invoke: (
    draft: D,
    input: HostedModelInput,
    port: Http["port"],
    check: () => void,
    onText?: (text: string) => void,
  ) => ReturnType<typeof inferVertexAi>,
) {
  onTestFinished(http.close);
  const onText = vi.fn();
  const { port, records } = http;
  const input = question(draft.model);
  const run = (
    change: Partial<D> = {},
    notify?: (text: string) => void,
    query: HostedModelInput = input,
  ) => invoke({ ...draft, ...change }, query, port, port.assertCurrent, notify);
  async function refuse(mode: string) {
    http.setMode(mode);
    await expect(run({}, onText)).rejects.toThrow();
    expect(onText).not.toHaveBeenCalled();
  }
  async function withdraw(
    mode: string,
    count = 1,
    beforeAbort?: () => Promise<void>,
  ) {
    const held = new Promise<ServerResponse>((resolve) =>
      http.setMode(mode, resolve),
    );
    const rejected = expect(run({}, onText)).rejects.toThrow();
    const closed = once(await held, "close");
    expect(records).toHaveLength(count);
    expect(records.at(-1)?.ended).toBe(false);
    await beforeAbort?.();
    http.abort.abort();
    await rejected;
    await closed;
    expect(records.at(-1)).toMatchObject({ closed: true, ended: false });
    expect(onText).not.toHaveBeenCalled();
  }
  return { run, records, input, onText, refuse, withdraw };
}
function vertexDraft(
  credential: "service-account" | "access-token" = "service-account",
): VertexAiDraft {
  return {
    providerId: "google-vertex",
    name: "Vertex",
    family: "gemini_generate_content",
    baseUrl: "https://us-central1-aiplatform.googleapis.com/v1",
    model: "gemini-2.5-flash",
    authentication: "api-key",
    apiKey: credential === "service-account" ? gcpKeyFile() : TOKEN,
    tokenParameter: "max_tokens",
    vertex: { project: "my-project-123", location: "us-central1", credential },
  };
}
async function vertex(credential?: VertexAiDraft["vertex"]["credential"]) {
  const http = await vertexFixture();
  const draft = vertexDraft(credential);
  return {
    ...inference(http, draft, inferVertexAi),
    draft,
    faults: http.faults,
  };
}
it.each(["service-account", "access-token"] as const)(
  "uses actual %s auth and exact finite Vertex protocol",
  async (credential) => {
    const fixture = await vertex(credential);
    const { draft: configured, onText, input } = fixture;
    await expect(fixture.run({}, onText)).resolves.toEqual({
      providerId: "google-vertex",
      model: input.model,
      answer: "Exact Vertex answer.",
    });
    expect(fixture.records).toHaveLength(
      credential === "service-account" ? 2 : 1,
    );
    if (credential === "service-account")
      expect(fixture.records[0]).toMatchObject({
        path: "/token",
        authenticated: true,
        ended: true,
      });
    const call = fixture.records.at(-1);
    expect(call).toMatchObject({
      path: "/v1/projects/my-project-123/locations/us-central1/publishers/google/models/gemini-2.5-flash:generateContent",
      authenticated: true,
      ended: true,
    });
    expect(JSON.parse(call?.body ?? "null")).toEqual({
      contents: [{ role: "user", parts: [{ text: "Actual question." }] }],
      systemInstruction: { parts: [{ text: "Stay concise." }] },
      generationConfig: { maxOutputTokens: 32 },
    });
    expect(call?.body).not.toContain(configured.apiKey);
    expect(onText).toHaveBeenCalledExactlyOnceWith("Exact Vertex answer.");
    expect(fixture.faults).toEqual([]);
  },
);
it("uses same public target for global native and explicitly configured BYO mount", async () => {
  const { run, records } = await vertex("access-token");
  const global = vertexDraft("access-token");
  global.vertex.location = "global";
  global.baseUrl = vertexResourceBase(global.vertex);
  await run(global);
  expect(records[0]?.path).toContain("/locations/global/");
  await run({
    providerId: "byo-ai",
    baseUrl: "http://localhost:41999/custom/vertex",
  });
  expect(records[1]?.path).toBe(
    "/custom/vertex/projects/my-project-123/locations/us-central1/publishers/google/models/gemini-2.5-flash:generateContent",
  );
});
it.each(["unauthorized", "malformed", "echo"])(
  "does not publish a result after actual %s provider response",
  async (mode) => (await vertex()).refuse(mode),
);
it.each(["hold-token", "held"])(
  "physically closes actual %s response on original owner withdrawal",
  async (mode) =>
    (await vertex()).withdraw(mode, mode === "hold-token" ? 1 : 2),
);
it("refuses foreign provider/family/mode, unknown public fields and native endpoint mismatch before egress", async () => {
  const { run, draft, records } = await vertex();
  const { vertex: target } = draft;
  expect(
    VertexAiTargetSchema.safeParse({ ...target, accessToken: TOKEN }).success,
  ).toBe(false);
  for (const change of [
    { providerId: "openai" },
    { family: "openai_chat" as const },
    { baseUrl: "https://evil.example/v1" },
    { vertex: { ...target, project: "../secret" } },
  ])
    await expect(run(change)).rejects.toThrow();
  expect(records).toEqual([]);
  const missing = { ...draft, vertex: undefined };
  expect(() => vertexConnectionTarget(missing)).toThrow();
  expect(
    vertexConnectionTarget({ ...missing, providerId: "byo-ai" }),
  ).toBeNull();
});
function bedrockDraft(): BedrockAiDraft {
  return {
    providerId: "aws-bedrock",
    name: "Bedrock",
    family: "bedrock_converse",
    baseUrl: "https://bedrock-runtime.us-east-1.amazonaws.com/",
    model: "anthropic.claude-3-haiku-20240307-v1:0",
    authentication: "api-key",
    apiKey: JSON.stringify(BEDROCK_CREDENTIAL),
    tokenParameter: "max_tokens",
    bedrock: { region: "us-east-1", credential: "sigv4" },
  };
}

async function bedrock(withSession = true, tls = false) {
  const http = await bedrockFixture(withSession, tls);
  const draft = bedrockDraft();
  if (!withSession) {
    const { accessKeyId, secretAccessKey } = BEDROCK_CREDENTIAL;
    draft.apiKey = JSON.stringify({ accessKeyId, secretAccessKey });
  }
  return {
    ...inference(http, draft, inferBedrockAi),
    draft,
    origin: http.origin,
  };
}
it.each([
  { providerId: "aws-bedrock", tls: false, withSession: true },
  { providerId: "byo-ai", tls: false, withSession: true },
  { providerId: "aws-bedrock", tls: true, withSession: true },
  { providerId: "aws-bedrock", tls: true, withSession: false },
])(
  "executes genuine $providerId Converse and independently verified SigV4 (TLS=$tls, session=$withSession)",
  async ({ providerId, tls, withSession }) => {
    const { draft, records, input, origin, run, onText } = await bedrock(
      withSession,
      tls,
    );
    const configured = { ...draft, providerId };
    const selectedInput = tls
      ? question(
          "amazon.nova-lite-v1:0",
          "Keep it short.",
          "Real signed TLS question.",
          17,
        )
      : input;
    configured.model = selectedInput.model;
    const ambient = tls
      ? vi
          .spyOn(globalThis, "fetch")
          .mockRejectedValue(new Error("No ambient transport"))
      : null;
    expect(origin.startsWith("https:")).toBe(tls);
    if (providerId === "byo-ai")
      configured.baseUrl = "http://localhost:41999/custom/bedrock";

    await expect(run(configured, onText, selectedInput)).resolves.toEqual({
      providerId,
      model: selectedInput.model,
      answer: "Exact Bedrock answer.",
    });
    if (ambient) expect(ambient).not.toHaveBeenCalled();
    expect(records).toHaveLength(1);
    const call = records[0];
    expect(call).toMatchObject({ authenticated: true, ended: true });
    expect(call?.path).toBe(
      `${providerId === "byo-ai" ? "/custom/bedrock" : ""}/model/${encodeURIComponent(configured.model)}/converse`,
    );
    expect(JSON.parse(call?.body ?? "null")).toEqual({
      messages: [
        {
          role: "user",
          content: [{ text: selectedInput.messages[1].content }],
        },
      ],
      system: [{ text: selectedInput.messages[0].content }],
      inferenceConfig: { maxTokens: selectedInput.maxOutputTokens },
    });
    expect(call?.body).not.toContain(BEDROCK_CREDENTIAL.secretAccessKey);
    expect(onText).toHaveBeenCalledExactlyOnceWith("Exact Bedrock answer.");
  },
);
it.each(["unauthorized", "malformed", "echo", "tool-use"])(
  "rejects actual %s response without a published answer",
  async (mode) => (await bedrock()).refuse(mode),
);
it.each([false, true])(
  "physically aborts a held actual response on original owner withdrawal (TLS=%s)",
  async (tls) => (await bedrock(true, tls)).withdraw("held"),
);
it("fails before egress for invalid public target, credential, conversation and model binding", async () => {
  const { draft, run, input, records } = await bedrock();
  expect(
    BedrockAiTargetSchema.safeParse({
      ...draft.bedrock,
      secretAccessKey: BEDROCK_CREDENTIAL.secretAccessKey,
    }).success,
  ).toBe(false);
  for (const change of [
    { providerId: "openai" },
    { baseUrl: "https://evil.example/" },
    { model: "../other" },
    { apiKey: "{}" },
  ])
    await expect(run(change)).rejects.toThrow();
  await expect(
    run({}, undefined, {
      ...input,
      messages: [{ role: "system", content: "Only a system message." }],
    }),
  ).rejects.toThrow();
  expect(records).toEqual([]);
});

async function completedOwner(withSession = true) {
  const { run, records } = await bedrock(withSession);
  await expect(run()).resolves.toMatchObject({
    answer: "Exact Bedrock answer.",
  });
  expect(records[0]).toMatchObject({ authenticated: true, ended: true });
}
it("does not adopt a later owner when one captured request is held and another completes", async () => {
  const first = await bedrock();
  await first.withdraw("held", 1, completedOwner);
});
it.each(["secretAccessKey", "sessionToken"] as const)(
  "rejects a wrong actual %s at the independent AWS verifier",
  async (field) => {
    const { run, records, onText } = await bedrock(true, true);
    const apiKey = JSON.stringify({
      ...BEDROCK_CREDENTIAL,
      [field]: "wrongCredentialMaterial0123456789",
    });
    const rejected = run({ apiKey }, onText);
    await expect(rejected).rejects.toThrow();
    await expect(rejected).rejects.toMatchObject({ code: "authentication" });
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ authenticated: false, ended: true });
    expect(onText).not.toHaveBeenCalled();
  },
);
it("does not expose malformed credential source through its validation error", async () => {
  const { run, records } = await bedrock();
  const apiKey = "not JSON secret=privateCredentialMaterial";
  await expect(run({ apiKey })).rejects.toThrow(
    "Enter valid AWS credential JSON.",
  );
  expect(records).toEqual([]);
});
it("supports a long-term AWS key without an invented session token", () =>
  completedOwner(false));
it("rejects an ambiguous target and dot-segment model before egress", async () => {
  const { run, input, records } = await bedrock();
  await expect(
    run({ vertex: vertexDraft("access-token").vertex }),
  ).rejects.toThrow();
  const model = "..";
  await expect(
    run({ model }, undefined, { ...input, model }),
  ).rejects.toThrow();
  expect(records).toEqual([]);
});
it("refuses Bedrock in every generic API-key/request/answer/SSE boundary", async () => {
  const draft: AiConnectionDraft = {
    ...aiConnectionDraft("byo-ai"),
    family: "bedrock_converse",
    baseUrl: "https://bedrock-runtime.us-east-1.amazonaws.com",
    model: "amazon.nova-lite-v1:0",
    apiKey: "must-not-be-a-bearer",
  };
  const input = {
    model: draft.model,
    messages: [{ role: "user" as const, content: "question" }],
  };
  expect(() => aiConnectionHeaders(draft)).toThrow("signed");
  expect(() => aiInferenceRequest(draft, input)).toThrow("signed");
  expect(() => aiInferenceAnswer(draft.family, {})).toThrow("finite");
  const response = Response.json({});
  await expect(
    readAiTextStream(
      response,
      draft.family,
      () => {},
      () => {},
      new AbortController().signal,
    ),
  ).rejects.toThrow("finite");
  expect(response.body?.locked).toBe(false);
  await response.body?.cancel();
});
