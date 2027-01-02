import { afterEach, describe, expect, it, vi } from "vitest";
import { loadModelProvider, modelProviderRecord } from "../model-provider.js";
import { interpretCommand, interpretSeams } from "./interpret.js";
import { commandModelAvailable } from "./model-availability.js";
import {
  type SpeechRecognitionLike,
  createPushToTalk,
  detectSpeechRecognition,
  resetSpeechSeams,
  speechSeams,
} from "./speech.js";

describe("interpretCommand", () => {
  async function withoutModel(text: string) {
    const generate = vi.fn(async () => {
      throw new Error("model should not run");
    });
    interpretSeams.generateObject = generate;
    const result = await interpretCommand(text);
    expect(generate).not.toHaveBeenCalled();
    return result;
  }

  afterEach(() => {
    interpretSeams.generateObject = null;
    interpretSeams.loadModelProvider = loadModelProvider;
  });

  it("prefers the deterministic parser over the model", async () => {
    const result = await withoutModel("go to vault");
    expect(result).toEqual({
      source: "parse",
      command: { action: "navigate", path: "/vault" },
    });
  });

  it("refuses empty input without calling the model", async () => {
    const result = await withoutModel("   ");
    expect(result.source).toBe("none");
  });

  it("skips the Prompt API when inference is a local provider", async () => {
    interpretSeams.loadModelProvider = () =>
      modelProviderRecord({
        kind: "local",
        provider: "ollama",
        endpoint: "http://127.0.0.1:11434",
        model: "qwen2.5-vl:7b",
      });
    const result = await withoutModel("please open my vault please");
    expect(result.source).toBe("none");
    if (result.source === "none") {
      expect(result.reason).toMatch(/Settings › Features › On-device model/);
    }
  });
});

describe("passive command assistance detection", () => {
  afterEach(() => vi.unstubAllGlobals());
  it.each([
    ["available", true],
    ["readily", true],
    ["downloadable", true],
    ["after-download", true],
    ["downloading", false],
    ["unavailable", false],
    ["unknown", false],
  ] as const)(
    "checks %s without starting a session",
    async (state, expected) => {
      const availability = vi.fn().mockResolvedValue(state);
      const create = vi.fn();
      vi.stubGlobal("LanguageModel", { availability, create });
      expect(await commandModelAvailable()).toBe(expected);
      const text = [{ type: "text", languages: ["en"] }];
      expect(availability.mock.calls).toEqual([
        [{ expectedInputs: text, expectedOutputs: text }],
      ]);
      expect(create).not.toHaveBeenCalled();
    },
  );

  it("stays quiet when the API is absent, partial or denied", async () => {
    vi.stubGlobal("LanguageModel", undefined);
    expect(await commandModelAvailable()).toBe(false);
    const availability = vi.fn().mockRejectedValue(new Error("denied"));
    vi.stubGlobal("LanguageModel", { availability });
    expect(await commandModelAvailable()).toBe(false);
    expect(availability).not.toHaveBeenCalled();
    vi.stubGlobal("LanguageModel", { availability, create: vi.fn() });
    expect(await commandModelAvailable()).toBe(false);
  });
});

describe("detectSpeechRecognition", () => {
  afterEach(resetSpeechSeams);

  it("returns null when the browser has no engine", () => {
    speechSeams.globals = () => ({});
    expect(detectSpeechRecognition()).toBeNull();
    expect(createPushToTalk()).toBeNull();
  });
});

describe("createPushToTalk", () => {
  afterEach(() => {
    resetSpeechSeams();
    vi.useRealTimers();
  });

  function listen(
    options?: Parameters<typeof createPushToTalk>[0],
    onStart?: (engine: SpeechRecognitionLike) => void,
  ) {
    vi.useFakeTimers();
    const starts = vi.fn((engine: SpeechRecognitionLike) => onStart?.(engine));
    class Engine implements SpeechRecognitionLike {
      continuous = false;
      interimResults = false;
      lang = "";
      onresult: SpeechRecognitionLike["onresult"] = null;
      onerror: SpeechRecognitionLike["onerror"] = null;
      onend: SpeechRecognitionLike["onend"] = null;
      onstart: SpeechRecognitionLike["onstart"] = null;
      start() {
        starts(this);
      }
      stop() {
        this.onend?.();
      }
      abort() {}
    }
    speechSeams.globals = () => ({ SpeechRecognition: Engine });
    const talk = createPushToTalk(options);
    if (!talk) throw new Error("Missing speech session");
    talk.press();
    const engine = starts.mock.calls[0]?.[0];
    if (!engine) throw new Error("Speech engine did not start");
    return { talk, engine, starts };
  }

  function hear(rec: SpeechRecognitionLike, transcript: string) {
    rec.onresult?.({
      resultIndex: 0,
      results: [{ isFinal: true, 0: { transcript } }],
    });
  }

  it.each([
    ["press/release collects a final transcript", "go to vault", false],
    ["keeps a trailing result that arrives after onend", "copy password", true],
  ] as const)("%s", async (_, transcript, trailing) => {
    const { talk, engine } = listen({}, (rec) => {
      rec.onstart?.();
      if (!trailing) hear(rec, transcript);
    });
    const pending = talk.release();
    if (trailing) hear(engine, transcript);
    await vi.advanceTimersByTimeAsync(300);
    expect(await pending).toBe(transcript);
    expect(talk.diagnostics().results).toBeGreaterThan(0);
  });

  it("reads lang from a getter on each new listen session", async () => {
    const seen: string[] = [];
    let lang = "en-US";
    const { talk } = listen({ lang: () => lang }, (engine) =>
      seen.push(engine.lang),
    );
    const first = talk.release();
    await vi.advanceTimersByTimeAsync(300);
    await first;
    lang = "ja-JP";
    talk.press();
    expect(seen).toEqual(["en-US", "ja-JP"]);
  });

  it("does not restart after a spontaneous end — that would drop the mic", () => {
    const onEngineEnd = vi.fn();
    const { talk, engine, starts } = listen({ onEngineEnd });
    expect(starts).toHaveBeenCalledOnce();
    hear(engine, "hello");
    engine.onend?.();
    vi.advanceTimersByTime(500);
    expect(starts).toHaveBeenCalledOnce();
    expect(talk.listening).toBe(false);
    expect(onEngineEnd).toHaveBeenCalledWith("hello");
  });
});
