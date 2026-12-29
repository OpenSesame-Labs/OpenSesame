import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { MAX_AI_AUDIO_INPUT_BYTES as limit } from "./media.js";
import { aiConnectionFamilies, aiConnectionPreset } from "./presets.js";
import { inferSpeechAi } from "./speech-inference.js";
import type { AiSpeechTarget } from "./speech-target.js";
import {
  SCRIBE_TEXT,
  SCRIBE_TOKEN,
  ownedSpeechAudio,
  speechTlsFixture,
} from "./speech-tls.test-support.js";

const scribe: AiSpeechTarget = {
  providerId: "elevenlabs",
  baseUrl: "https://api.elevenlabs.io/v1",
  model: "scribe_v2",
  apiKey: SCRIBE_TOKEN,
  authentication: "api-key",
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function fixture(
  provider: AiSpeechTarget,
  baseUrl = provider.baseUrl,
  model = provider.model,
) {
  const infer = inferSpeechAi;
  const providerId =
    baseUrl === provider.baseUrl ? provider.providerId : "byo-ai";
  const target = { ...provider, providerId, baseUrl, model };
  const local = await speechTlsFixture(baseUrl);
  onTestFinished(() => local.close());
  const audio = ownedSpeechAudio();
  const run = (draft = target, owner = () => {}, port = local.port) =>
    infer(draft, audio, port, owner);
  const answer = SCRIBE_TEXT;
  const closed = () =>
    vi.waitFor(() => expect(local.records[0]?.closed).toBe(true), {
      timeout: 5000,
    });
  return { ...local, target, audio, run, answer, closed };
}

function forbidden(): never {
  throw new Error("Unexpected ambient request or authority capture");
}
async function success(
  provider: AiSpeechTarget,
  baseUrl: string,
  model = provider.model,
) {
  const local = await fixture(provider, baseUrl, model);
  const { port, target, run, records, audio, answer } = local;
  const ambient = vi.fn(forbidden);
  const capture = vi.fn(forbidden);
  vi.stubGlobal("fetch", ambient);
  port.capture = capture;
  const bytes = Buffer.from(audio.bytes);
  const result = run();

  const transcript = await result;
  expect(transcript).toEqual({ providerId: target.providerId, model, answer });
  expect(JSON.stringify(transcript)).not.toContain(provider.apiKey);
  expect(ambient).not.toHaveBeenCalled();
  expect(capture).not.toHaveBeenCalled();
  expect(records).toHaveLength(1);
  const row = records[0];
  expect(row).toMatchObject({ method: "POST", authenticated: true });
  expect(row?.body.toString()).not.toContain(provider.apiKey);
  const prefix = new URL(baseUrl).pathname;

  expect(row).toMatchObject({
    model,
    key: provider.apiKey,
    path: `${prefix}/speech-to-text`,
  });
  expect(row && "audio" in row && row.audio).toEqual(bytes);
}

async function largest(provider: AiSpeechTarget) {
  const { audio, run, records, answer } = await fixture(provider);
  const bytes = new Uint8Array(limit);
  bytes.set(audio.bytes);
  audio.bytes = bytes;
  await expect(run()).resolves.toMatchObject({ answer });
  const row = records[0];
  expect(row?.body.byteLength).toBeLessThanOrEqual(1024 * 1024);
  expect(row?.audio?.byteLength).toBe(limit);
}

const failures = [
  "unauthorized forbidden empty echo malformed provider-error",
  "wrong-mime oversized-text multibyte-text oversized-body",
]
  .join(" ")
  .split(" ");
async function rejectOutput(provider: AiSpeechTarget, mode: string) {
  const { state, run, records } = await fixture(provider);
  state.mode = mode;
  let error: unknown;
  try {
    await run();
  } catch (cause) {
    error = cause;
  }
  if (!(error instanceof Error))
    throw new Error("Expected inference rejection");
  expect(error.message).not.toBe("");
  for (const privateValue of [
    provider.apiKey,
    "must not consume",
    "accepted-is-not-transcribed",
  ])
    expect(error.message).not.toContain(privateValue);
  expect(records).toHaveLength(1);
}
const invalid = [
  ["providerId", "openai"],
  ["authentication", "none"],
  ["apiKey", ""],
  ["apiKey", "private\r\nheader"],
];
async function invalidTarget(
  provider: AiSpeechTarget,
  field: string,
  value: string,
) {
  const { target, run, records } = await fixture(provider);
  await expect(run({ ...target, [field]: value })).rejects.toMatchObject({
    code: "configuration",
  });
  expect(records).toEqual([]);
}

describe("finite Scribe transcription over independently owned verified TLS", () => {
  it.each([scribe.baseUrl, "https://speech.example/custom/v1"])(
    "consumes actual multipart local audio at %s without ambient fetch",
    (base) => success(scribe, base),
  );
  it("fits the largest accepted local audio inside the serialized native request bound", () =>
    largest(scribe));
  it("rejects oversized serialization before network even if the local serializer changes", async () => {
    const { run, records } = await fixture(scribe);
    vi.spyOn(Request.prototype, "arrayBuffer").mockResolvedValueOnce(
      new ArrayBuffer(1024 * 1024 + 1),
    );
    await expect(run()).rejects.toMatchObject({ code: "configuration" });
    expect(records).toHaveLength(0);
  });
  it.each(failures)(
    "rejects %s without returning provider/private output",
    (mode) => rejectOutput(scribe, mode),
  );
  it.each([
    ...invalid,
    ["model", "../account"],
    ["baseUrl", "https://private:secret@unowned.example/v1"],
    ["baseUrl", "https://unowned.example/v1?key=credential"],
  ])("rejects an invalid closed target before network: %s", (key, value) =>
    invalidTarget(scribe, key, value),
  );
  it("exposes the completed native and BYO transcription configuration from one catalog", () => {
    expect(aiConnectionPreset("elevenlabs")).toMatchObject({
      family: "elevenlabs_scribe",
      baseUrl: scribe.baseUrl,
    });
    expect(aiConnectionFamilies("byo-ai").map((family) => family.id)).toContain(
      "elevenlabs_scribe",
    );
  });
});
