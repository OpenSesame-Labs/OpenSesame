import { once } from "node:events";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { inferDeepgramAi } from "./deepgram-inference.js";
import { validateDeepgramSpeechTarget } from "./deepgram-target.js";
import {
  DEEPGRAM_TEXT,
  DEEPGRAM_TOKEN,
  deepgramTlsFixture,
} from "./deepgram-tls.test-support.js";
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
const deepgram: AiSpeechTarget = {
  providerId: "deepgram",
  baseUrl: "https://api.deepgram.com/v1",
  model: "nova-3",
  apiKey: DEEPGRAM_TOKEN,
  authentication: "api-key",
};
const custom = "https://speech.example/custom/runtime";
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function fixture(
  provider: AiSpeechTarget,
  baseUrl = provider.baseUrl,
  model = provider.model,
) {
  const raw = provider === deepgram;
  const infer = raw ? inferDeepgramAi : inferSpeechAi;
  const providerId =
    baseUrl === provider.baseUrl ? provider.providerId : "byo-ai";
  const target = { ...provider, providerId, baseUrl, model };
  const local = await (raw
    ? deepgramTlsFixture(baseUrl, model)
    : speechTlsFixture(baseUrl));
  onTestFinished(() => local.close());
  const audio = ownedSpeechAudio();
  const run = (draft = target, owner = () => {}, port = local.port) =>
    infer(draft, audio, port, owner);
  const answer = raw ? DEEPGRAM_TEXT : SCRIBE_TEXT;
  async function closed() {
    const response = local.state.heldResponse;
    if (!response) throw new Error("Expected a held TLS response");
    if (!response.closed)
      await once(response, "close", { signal: AbortSignal.timeout(5000) });
    expect(local.records[0]?.closed).toBe(true);
  }
  return { ...local, target, audio, run, answer, closed };
}

function forbidden(): never {
  throw new Error("Unexpected ambient request or authority capture");
}
async function success(
  provider: AiSpeechTarget,
  baseUrl: string,
  model = provider.model,
  expectedProviderId?: string,
) {
  const local = await fixture(provider, baseUrl, model);
  const { port, target, run, records, audio, answer } = local;
  const ambient = vi.fn(forbidden);
  const capture = vi.fn(forbidden);
  vi.stubGlobal("fetch", ambient);
  port.capture = capture;
  const bytes = Buffer.from(audio.bytes);
  const result = run();
  if (provider === deepgram) audio.bytes.fill(0);
  const transcript = await result;
  expect(transcript).toEqual({
    providerId: expectedProviderId ?? target.providerId,
    model,
    answer,
  });
  expect(JSON.stringify(transcript)).not.toContain(provider.apiKey);
  expect(ambient).not.toHaveBeenCalled();
  expect(capture).not.toHaveBeenCalled();
  expect(records).toHaveLength(1);
  const row = records[0];
  expect(row).toMatchObject({ method: "POST", authenticated: true });
  expect(row?.body.toString()).not.toContain(provider.apiKey);
  const prefix = new URL(baseUrl).pathname;
  if (provider === deepgram) {
    expect(row).toMatchObject({
      authorization: `Token ${provider.apiKey}`,
      mime: "audio/wav",
      accept: "application/json",
      path: `${prefix}/listen?model=${encodeURIComponent(model)}&smart_format=true&language=en&multichannel=false`,
    });
    expect(row?.body).toEqual(bytes);
    return;
  }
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
  expect(
    row && "audio" in row ? row.audio?.byteLength : row?.body.byteLength,
  ).toBe(limit);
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

async function withdraw(provider: AiSpeechTarget, reason = "transport") {
  const local = await fixture(provider);
  local.state.mode = "held";
  const caller = new AbortController();
  const owner = new AbortController();
  const port = provider === scribe ? local.port : { ...local.port };
  if (provider === deepgram)
    port.signal = AbortSignal.any([port.signal, caller.signal, owner.signal]);
  const run = () =>
    local.run(local.target, () => owner.signal.throwIfAborted(), port);
  const rejection = expect(run()).rejects.toThrow();
  await local.held;
  expect(local.records[0]).toMatchObject({
    authenticated: true,
    ended: false,
    closed: false,
  });
  if (reason === "caller") caller.abort();
  else if (reason === "owner") owner.abort();
  else local.abort.abort();
  await rejection;
  await local.closed();
  expect(local.records[0]?.ended).toBe(false);
  await expect(run()).rejects.toThrow();
  expect(local.records).toHaveLength(1);
}

const replacements = ["signal", "fetch", "assertCurrent", "owner"];
async function replace(provider: AiSpeechTarget, change: string) {
  const { abort, port, run, target, records, held, state, release, closed } =
    await fixture(provider);
  const owner = new AbortController();
  function mutate() {
    if (change === "abort") abort.abort();
    if (change === "signal") port.signal = new AbortController().signal;
    if (change === "fetch") port.fetch = vi.fn();
    if (change === "assertCurrent") port.assertCurrent = () => {};
    if (change === "owner") owner.abort();
  }
  const check = () => owner.signal.throwIfAborted();
  if (provider === deepgram) {
    state.mode = "held";
    const rejection = expect(run(target, check)).rejects.toThrow();
    await held;
    mutate();
    release();
    await rejection;
    await closed();
    expect(records).toHaveLength(1);
    return;
  }
  const serialize = Request.prototype.arrayBuffer;
  vi.spyOn(Request.prototype, "arrayBuffer").mockImplementationOnce(
    async function (this: Request) {
      const body = await serialize.call(this);
      mutate();
      return body;
    },
  );
  await expect(run(target, check)).rejects.toThrow();
  expect(records).toHaveLength(0);
}

async function reentrant(provider: AiSpeechTarget) {
  const { port, target, run, records } = await fixture(provider);
  await expect(
    run(target, () => {
      port.signal = new AbortController().signal;
    }),
  ).rejects.toMatchObject({ code: "stale" });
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
  it("physically closes a held TLS stream on original owner withdrawal without a late answer", () =>
    withdraw(scribe));
  it.each(["abort", ...replacements])(
    "retains the original transport across multipart serialization: %s",
    (change) => replace(scribe, change),
  );
  it("rejects withdrawal inside an owner callback before HTTP", () =>
    reentrant(scribe));
});
describe("finite Deepgram raw audio over independently owned verified TLS", () => {
  it.each([deepgram.baseUrl, custom])(
    "consumes the exact owned raw bytes and fixed query under %s",
    (base) => success(deepgram, base),
  );
  it("accepts the existing maximum local audio bound without request expansion", () =>
    largest(deepgram));
  it.each([
    ...failures,
    ..."payment limited whitespace category-error accepted".split(" "),
    ..."missing-results missing-transcript extra-channel empty-alternatives".split(
      " ",
    ),
  ])(
    "rejects %s without accepting a key check or exposing upstream output",
    (mode) => rejectOutput(deepgram, mode),
  );
  it.each([
    ...invalid,
    ["model", "nova/2"],
    ["model", "x".repeat(101)],
    ["model", "../projects"],
    ["baseUrl", "https://user:secret@unowned.example/v1"],
    [
      "baseUrl",
      "https://unowned.example/v1?callback=https://untrusted.example",
    ],
    ["baseUrl", "http://unowned.example/v1"],
    ["baseUrl", "https://unowned.example/%2e%2e/v1"],
    ["baseUrl", `https://unowned.example/${DEEPGRAM_TOKEN}`],
  ])("rejects invalid closed target %s before HTTP", (key, value) =>
    invalidTarget(deepgram, key, value),
  );
  it.each(["caller", "owner", "transport"])(
    "physically closes the original held TLS response on %s withdrawal",
    (reason) => withdraw(deepgram, reason),
  );
  it.each(replacements)(
    "rejects original %s replacement before returning a late transcript",
    (change) => replace(deepgram, change),
  );
  it("detects reentrant authority replacement inside the owner before HTTP", () =>
    reentrant(deepgram));
  it("normalizes the MIME of actual WAV without a multipart envelope or text prompt", async () => {
    const { run, audio, records } = await fixture(deepgram);
    audio.mimeType = "audio/wav;codecs=pcm";
    await expect(run()).resolves.toMatchObject({ answer: DEEPGRAM_TEXT });
    expect(records[0]?.body).toEqual(Buffer.from(audio.bytes));
    expect(records[0]).toMatchObject({ mime: "audio/wav" });
  });
  it.each([
    ["deepgram", deepgram.baseUrl, "nova-2"],
    ["byo-ai", custom, "custom_model.v2-tenant"],
  ])(
    "consumes configured %s transcription at %s with model %s",
    (id, base, model) => success(deepgram, base, model, id),
  );
  it("rejects a request when the TLS oracle owns a different configured model", async () => {
    const { target, run, records } = await fixture(deepgram);
    await expect(run({ ...target, model: "nova-2" })).rejects.toMatchObject({
      code: "response",
    });
    expect(records[0]).toMatchObject({
      authenticated: false,
      path: "/v1/listen?model=nova-2&smart_format=true&language=en&multichannel=false",
    });
  });
  it("projects only the first alternative, without provider metadata or URLs", async () => {
    const { state, run } = await fixture(deepgram);
    state.mode = "first-alternative";
    expect(await run()).toEqual({
      providerId: "deepgram",
      model: "nova-3",
      answer: DEEPGRAM_TEXT,
    });
  });
  it("validates public target fields without granting a missing credential", () => {
    const draft = { ...deepgram, apiKey: "" };
    expect(validateDeepgramSpeechTarget(draft, false).apiKey).toBe("");
    expect(() => validateDeepgramSpeechTarget(draft)).toThrow();
    expect(() =>
      validateDeepgramSpeechTarget({ ...deepgram, model: DEEPGRAM_TOKEN }),
    ).toThrow("Keep the API key out of public transcription fields.");
  });
  it.each(["empty", "oversized", "wrong-mime", "wrong-magic"])(
    "rejects %s audio before HTTP",
    async (mode) => {
      const { audio, run, records } = await fixture(deepgram);
      if (mode === "empty") audio.bytes = new Uint8Array();
      if (mode === "oversized") audio.bytes = new Uint8Array(limit + 1);
      if (mode === "wrong-magic") audio.bytes.fill(0);
      if (mode === "wrong-mime") audio.mimeType = "text/plain";
      await expect(run()).rejects.toMatchObject({ code: "configuration" });
      expect(records).toEqual([]);
    },
  );
});
