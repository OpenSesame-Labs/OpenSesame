// @vitest-environment jsdom
import type { CommandAssistContribution } from "@opensesame/app-core/lib/capabilities/runtime-contract.js";
import { resetSpeechSeams } from "@opensesame/app-core/lib/command-bar/speech.js";
import { registerContributionForTest } from "@opensesame/app-core/lib/contributions.js";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import {
  MemoryRouter,
  type MemoryRouterProps,
  useLocation,
} from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommandBar } from "./CommandBar.js";
import { CommandBarVoice } from "./command-bar-voice.js";
import { installFakeSpeech } from "./command-bar-voice.test-support.js";
import { expectInTray, inTray } from "./tray.test-support.js";

const button = (name: string) => screen.getByRole("button", { name });
const startListening = () => fireEvent.click(button("Start listening"));

describe("command-bar-voice", () => {
  function mount(announceStart = true) {
    const { engines } = installFakeSpeech(announceStart);
    const handlers = {
      setNotice: vi.fn(),
      setValue: vi.fn(),
      run: vi.fn(async () => {}),
    };
    render(<CommandBarVoice {...handlers} busy={false} />);
    return { ...handlers, engines };
  }

  async function pressAndRelease() {
    startListening();
    fireEvent.click(
      await screen.findByRole("button", { name: "Stop listening" }),
    );
  }

  describe("CommandBarVoice failures", () => {
    afterEach(() => {
      cleanup();
      resetSpeechSeams();
    });

    it("drops trailing speech when Escape cancels after stop", async () => {
      const { setValue, run, engines } = mount();
      startListening();
      act(() => engines[0]?.hear("open settings"));
      fireEvent.click(button("Stop listening"));
      fireEvent.keyDown(window, { key: "Escape" });
      await act(async () => {
        engines[0]?.hear("stale transcript");
        engines[0]?.onend?.();
      });
      expect(engines[0]?.aborted).toBe(true);
      expect(setValue).toHaveBeenLastCalledWith("");
      expect(run).not.toHaveBeenCalled();
    });

    it("sends a blocked microphone to the tray and marks the mic key", async () => {
      const { engines } = mount();
      startListening();
      act(() => engines[0]?.fail("not-allowed"));
      const name = "Microphone permission is blocked for this site.";
      await expectInTray(name);
      expect(screen.getByRole("img", { name })).toBeTruthy();
      expect(document.querySelector(".status-mark")?.className).toContain(
        "status-mark--err",
      );
    });

    it("sends an engine that never started to the tray, with a mark", async () => {
      mount(false);
      await pressAndRelease();
      await expectInTray("Voice input didn’t start");
      expect(
        screen.getByRole("img", { name: /^Voice input didn’t start/ }),
      ).toBeTruthy();
    });

    it("keeps the speak-again guidance in the status line, not the tray", async () => {
      const { setNotice } = mount();
      await pressAndRelease();
      await waitFor(() =>
        expect(setNotice).toHaveBeenCalledWith(
          "No speech heard. Speak while the mic is lit, then tap it again.",
        ),
      );
      expect(inTray(/No speech heard/)).toBe(false);
      expect(screen.queryByRole("img")).toBeNull();
    });
  });
});

function RouteProbe() {
  return <output data-testid="path">{useLocation().pathname}</output>;
}

describe("live", () => {
  let release: (() => void) | null = null;

  afterEach(() => {
    cleanup();
    release?.();
    release = null;
    resetSpeechSeams();
  });

  const noMatch = (reason: string) =>
    vi.fn(async () => ({ source: "none" as const, reason }));
  function liveBar(
    interpret: CommandAssistContribution["interpret"],
    children?: ReactNode,
    router?: MemoryRouterProps,
  ) {
    const { engines } = installFakeSpeech(true);
    release = registerContributionForTest("command-assist", {
      id: "test-model",
      order: 0,
      interpret,
      Voice: CommandBarVoice,
    });
    render(
      <MemoryRouter {...router}>
        <CommandBar />
        {children}
      </MemoryRouter>,
    );
    return { engines, interpret };
  }

  describe("CommandBar with voice input", () => {
    it("uses the same local focus path from speech and keyboard without asking a model", async () => {
      const { engines, interpret } = liveBar(
        noMatch("No match"),
        <button type="button">Add item</button>,
      );
      const field = screen.getByRole("combobox");
      const add = button("Add item");
      startListening();
      act(() => engines[0]?.hear("focus Add item"));
      fireEvent.click(button("Stop listening"));
      await waitFor(() => expect(document.activeElement).toBe(add));
      act(() => field.focus());
      fireEvent.change(field, { target: { value: "/focus add item" } });
      fireEvent.submit(field);
      expect(document.activeElement).toBe(add);
      expect(interpret).not.toHaveBeenCalled();
    });

    it("restores a typed draft after cancellation and settles a spoken link exactly once on Enter", async () => {
      const { engines, interpret } = liveBar(
        noMatch("no match"),
        <>
          <RouteProbe />
          <a href="/OpenSesame/vault/new">New item</a>
        </>,
        { initialEntries: ["/OpenSesame/vault"], basename: "/OpenSesame" },
      );
      const field = screen.getByRole<HTMLInputElement>("combobox");
      fireEvent.change(field, { target: { value: "draft" } });
      startListening();
      act(() => engines[0]?.hear("wrong"));
      fireEvent.keyDown(window, { key: "Escape" });
      expect(field.value).toBe("draft");
      startListening();
      act(() => engines[1]?.hear("click new item"));
      expect(field.readOnly).toBe(true);
      fireEvent.keyDown(field, { key: "Enter" });
      fireEvent.submit(field);
      await waitFor(() =>
        expect(screen.getByTestId("path").textContent).toBe("/vault/new"),
      );
      expect(field.readOnly).toBe(false);
      expect(engines).toHaveLength(2);
      expect(interpret).not.toHaveBeenCalled();
    });
    it("lets a touch user cancel partial speech without a command or a lost draft", () => {
      const { engines, interpret } = liveBar(vi.fn());
      const field = screen.getByRole<HTMLInputElement>("combobox");
      fireEvent.change(field, { target: { value: "unfinished" } });
      startListening();
      act(() => engines[0]?.hear("/search "));
      expect(screen.queryByRole("listbox")).toBeNull();
      expect(screen.getByRole("status").textContent).toContain("Listening");
      fireEvent.click(button("Cancel listening"));
      expect(engines[0]?.aborted).toBe(true);
      expect(interpret).not.toHaveBeenCalled();
      expect(field.value).toBe("unfinished");
      expect(document.activeElement).toBe(button("Start listening"));
    });

    it("keeps one live push-to-talk while interim words re-render the bar", () => {
      const { engines } = liveBar(async () => ({
        source: "none",
        reason: "Empty command.",
      }));
      startListening();
      act(() => engines[0]?.hear("go to"));
      act(() => engines[0]?.hear("go to vault"));
      expect(
        screen.getByRole<HTMLInputElement>("combobox", { name: "Command" })
          .value,
      ).toBe("go to vault");
      expect(engines).toHaveLength(1);
      expect(engines[0]?.aborted).toBe(false);
    });
  });
});
