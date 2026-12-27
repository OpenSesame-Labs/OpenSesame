import { afterEach, describe, expect, it, vi } from "vitest";
import { loadModelProvider } from "../model-provider.js";
import { interpretCommand, interpretSeams } from "./interpret.js";
import { commandModelAvailable } from "./model-availability.js";

describe("interpretCommand", () => {
  afterEach(() => {
    interpretSeams.generateObject = null;
    interpretSeams.loadModelProvider = loadModelProvider;
  });

  it("prefers the deterministic parser over the model", async () => {
    let called = false;
    interpretSeams.generateObject = async () => {
      called = true;
      throw new Error("model should not run");
    };

    const result = await interpretCommand("go to vault");
    expect(result).toEqual({
      source: "parse",
      command: { action: "navigate", path: "/vault" },
    });
    expect(called).toBe(false);
  });

  it("refuses empty input without calling the model", async () => {
    const result = await interpretCommand("   ");
    expect(result.source).toBe("none");
  });

  it("skips the Prompt API when inference is a local provider", async () => {
    let called = false;
    interpretSeams.generateObject = async () => {
      called = true;
      throw new Error("model should not run");
    };
    interpretSeams.loadModelProvider = () => ({
      kind: "local",
      provider: "ollama",
      endpoint: "http://127.0.0.1:11434",
      model: "qwen2.5-vl:7b",
      voice: {
        provider: "browser-speech",
        kind: "browser",
        endpoint: "",
        model: "en-US",
      },
      inference: {
        kind: "local",
        provider: "ollama",
        endpoint: "http://127.0.0.1:11434",
        model: "qwen2.5-vl:7b",
      },
    });

    const result = await interpretCommand("please open my vault please");
    expect(result.source).toBe("none");
    if (result.source === "none") {
      expect(result.reason).toMatch(/Settings › Features › On-device model/);
    }
    expect(called).toBe(false);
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
