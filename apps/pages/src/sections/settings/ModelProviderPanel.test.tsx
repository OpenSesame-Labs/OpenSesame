import { browserInferenceSeams } from "@opensesame/app-core/lib/browser-inference.js";
import {
  resetSpeechSeams,
  speechSeams,
} from "@opensesame/app-core/lib/command-bar/speech.js";
import {
  type HostedModelConnection,
  bindHostedModelAuthority,
} from "@opensesame/app-core/lib/hosted-model-authority.js";
import { kvSetDurable } from "@opensesame/app-core/lib/kv.js";
import { notifyModelKeys } from "@opensesame/app-core/lib/model-keys/active.js";
import {
  MODEL_PROVIDER_KEY,
  loadModelProvider,
  modelProviderRecord,
  modelProviderSeams,
  saveModelProvider,
} from "@opensesame/app-core/lib/model-provider.js";
import { modelSlugSeams } from "@opensesame/app-core/lib/model-slugs.js";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectInTray } from "../../components/tray.test-support.js";
import { AiStep } from "../../screens/setup/steps/AiStep.js";
import { connectionRecord } from "../connections/section-fixtures.test-support.js";
import {
  EmbeddedModelProviderPanel,
  ModelProviderPanel,
} from "./ModelProviderPanel.js";

const originalSeams = { ...browserInferenceSeams };
const originalList = modelSlugSeams.listConnections;

function browserModel(available: boolean) {
  browserInferenceSeams.isSecureContext = () => true;
  browserInferenceSeams.languageModel = () =>
    available ? { availability: async () => "available" } : null;
  browserInferenceSeams.gpu = () => null;
}

function speechAvailable() {
  speechSeams.globals = () => ({
    SpeechRecognition: class {
      continuous = false;
      interimResults = false;
      lang = "";
      onresult = null;
      onerror = null;
      onend = null;
      start() {}
      stop() {}
      abort() {}
    },
  });
}

beforeEach(async () => {
  await kvSetDurable(MODEL_PROVIDER_KEY, "");
  speechAvailable();
  modelSlugSeams.listConnections = async () => [];
});

afterEach(() => {
  cleanup();
  Object.assign(browserInferenceSeams, originalSeams);
  modelSlugSeams.listConnections = originalList;
  resetSpeechSeams();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function commandSetup(state: "available" | "unavailable") {
  const create = vi.fn();
  const availability = vi.fn().mockResolvedValue(state);
  vi.stubGlobal("LanguageModel", { availability, create });
  render(
    <MemoryRouter
      initialEntries={[
        {
          pathname: "/settings/features/ai/support.local-ai",
          state: { forCommands: true },
        },
      ]}
    >
      <EmbeddedModelProviderPanel />
      <input id="command-bar-input" defaultValue="Where are my passwords?" />
    </MemoryRouter>,
  );
  return { availability, create };
}

describe("command setup", () => {
  it("only checks text support, then returns to the original input without running it", async () => {
    const { availability, create } = commandSetup("available");
    await userEvent.click(
      await screen.findByRole("button", { name: /Try a command/ }),
    );
    expect(document.activeElement).toBe(screen.getByRole("textbox"));
    expect(screen.getByRole("textbox")).toHaveProperty(
      "value",
      "Where are my passwords?",
    );
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(availability).toHaveBeenCalledTimes(1);
    expect(create).not.toHaveBeenCalled();
  });

  it("keeps an existing model until the user agrees to change the shared choice", async () => {
    const record = modelProviderRecord({
      kind: "local",
      provider: "ollama",
      model: "llama3.2",
      endpoint: "http://localhost:11434",
    });
    await saveModelProvider(record);
    const { create } = commandSetup("available");
    const change = await screen.findByRole("button", {
      name: /Switch commands, Support and password changes/,
    });
    expect(loadModelProvider()).toEqual(record);
    expect(screen.queryByRole("button", { name: /Try a command/ })).toBeNull();
    await userEvent.click(change);
    await screen.findByRole("button", { name: /Try a command/ });
    expect(loadModelProvider().kind).toBe("none");
    expect(loadModelProvider().voice).toEqual(record.voice);
    expect(create).not.toHaveBeenCalled();
  });

  it("does not suggest a command or change the model when support has disappeared", async () => {
    const { create } = commandSetup("unavailable");
    await screen.findByRole("img", { name: /model is unavailable/ });
    expect(screen.queryByRole("button")).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });
});

async function selectVoice(model: string) {
  await userEvent.selectOptions(
    await screen.findByLabelText("Voice model"),
    `browser-speech/${model}`,
  );
  await waitFor(() => {
    expect(loadModelProvider().voice).toEqual({
      provider: "browser-speech",
      kind: "browser",
      endpoint: "",
      model,
    });
  });
}

async function selectLocalModel(model: string) {
  await userEvent.selectOptions(
    await screen.findByLabelText("Inference model"),
    `ollama/${model}`,
  );
  await waitFor(() => {
    expect(loadModelProvider()).toMatchObject({
      provider: "ollama",
      kind: "local",
      inference: { provider: "ollama", model },
    });
  });
}

function optionValues(select: HTMLElement) {
  return Array.from(
    select.querySelectorAll("option"),
    (option) => option.value,
  );
}

describe.each([
  { name: "AiStep", Picker: AiStep },
  { name: "ModelProviderPanel", Picker: ModelProviderPanel },
])("$name", ({ Picker }) => {
  it("withholds browser inference when the device cannot carry one", async () => {
    browserModel(false);
    render(<Picker />);
    const inference = await screen.findByLabelText("Inference model");
    expect(optionValues(inference)).not.toContain("browser/");
  });
});

describe("AiStep", () => {
  beforeEach(() => {
    browserModel(true);
    render(<AiStep />);
  });
  it("offers voice and inference slug selects", async () => {
    expect(await screen.findByLabelText("Voice model")).toBeTruthy();
    expect(screen.getByLabelText("Inference model")).toBeTruthy();
  });

  it("persists a speech language and an inference slug", async () => {
    await selectVoice("de-DE");
    await selectLocalModel("qwen2.5-vl:7b");
  });
});

const hosted = {
  kind: "hosted",
  provider: "openai",
  endpoint: "https://api.openai.com/v1",
  model: "gpt-4o",
};

function hostedNotice() {
  return screen.findByRole("img", {
    name: "To use a hosted model, verify the connection and enable Remote AI support and External connectors.",
  });
}

describe("ModelProviderPanel", () => {
  beforeEach(() => browserModel(false));

  it("offers one voice select and one inference select", async () => {
    browserModel(true);
    render(<ModelProviderPanel />);
    expect(
      await screen.findByRole("heading", { name: /^Models/ }),
    ).toBeTruthy();
    expect(screen.getByLabelText("Voice model")).toBeTruthy();
    expect(screen.getByLabelText("Inference model")).toBeTruthy();
  });

  it("records a browser-speech language slug", async () => {
    browserModel(true);
    render(<ModelProviderPanel />);
    await selectVoice("ja-JP");
  });

  it("records a local inference slug without a harness connection", async () => {
    render(<ModelProviderPanel />);
    await selectLocalModel("llama3.2");
  });

  it("offers hosted harness slugs only after that provider is connected", async () => {
    modelSlugSeams.listConnections = async () => [
      connectionRecord({
        connectionId: "c_openai",
        connectionRef: "ref",
        logicalName: "openai",
        displayName: "OpenAI",
        providerId: "openai",
        organizationId: "org",
      }),
    ];
    render(<ModelProviderPanel />);

    const inference = await screen.findByLabelText("Inference model");
    expect(optionValues(inference)).toContain("openai/gpt-4o");
    await userEvent.selectOptions(inference, "openai/gpt-4o");
    await waitFor(() => {
      expect(loadModelProvider().inference).toEqual(hosted);
    });
  });

  it("describes a stored hosted model as selected rather than already running", async () => {
    await kvSetDurable(MODEL_PROVIDER_KEY, JSON.stringify(hosted));
    render(<ModelProviderPanel />);
    expect(await hostedNotice()).toBeTruthy();
    expect(screen.queryByText(/Running at the provider/)).toBeNull();
  });

  it("restores the saved native selection when its credential authority becomes ready", async () => {
    const connection: HostedModelConnection = {
      connectionId: "native-ai-saved",
      providerId: "byo-ai",
      status: "connected",
      method: "api-key",
      model: "custom-chat",
      endpoint: "https://models.example/custom/v1",
      name: "Private chat",
    };
    let available: HostedModelConnection[] = [];
    const release = bindHostedModelAuthority({
      assertCurrent: () => {},
      fetch,
      read: (id) => available.find((row) => row.connectionId === id) ?? null,
      connections: () => available,
      execute: async () => null,
    });
    const inference = {
      kind: "hosted",
      provider: connection.providerId,
      endpoint: connection.endpoint,
      model: connection.model,
      connectionId: connection.connectionId,
    };
    try {
      await kvSetDurable(
        MODEL_PROVIDER_KEY,
        JSON.stringify({ ...inference, inference }),
      );
      render(<ModelProviderPanel />);
      // Wait for the initial option discovery to finish before authority becomes ready.
      await hostedNotice();
      await waitFor(() => {
        expect(screen.getByLabelText("Inference model")).toHaveProperty(
          "value",
          "",
        );
      });
      act(() => {
        available = [connection];
        notifyModelKeys();
      });
      await waitFor(() => {
        expect(screen.getByLabelText("Inference model")).toHaveProperty(
          "value",
          "connection:native-ai-saved",
        );
      });
      expect(loadModelProvider().inference).toEqual(inference);
    } finally {
      release();
    }
  });
  it("sends a failed save to the tray", async () => {
    vi.spyOn(modelProviderSeams, "saveModelProvider").mockRejectedValue(
      new Error("disk full"),
    );
    render(<ModelProviderPanel />);
    await userEvent.selectOptions(
      await screen.findByLabelText("Inference model"),
      "ollama/llama3.2",
    );
    await expectInTray("Could not save this choice on this device.");
  });

  it("withholds the voice catalog when speech recognition is missing", async () => {
    browserModel(true);
    speechSeams.globals = () => ({});
    render(<ModelProviderPanel />);

    const voice =
      await screen.findByLabelText<HTMLSelectElement>("Voice model");
    expect(voice.disabled).toBe(true);
    expect(voice.querySelector("option")?.textContent).toBe("Unavailable");
  });
});
