// @vitest-environment jsdom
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
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommandBar } from "./CommandBar.js";
import { CommandBarVoice } from "./command-bar-voice.js";
import { installFakeSpeech } from "./command-bar-voice.test-support.js";
import { expectInTray, inTray } from "./tray.test-support.js";

describe("command-bar-voice", () => {
  const mount = (setNotice: (text: string | null) => void = vi.fn()) =>
    render(
      <CommandBarVoice
        setValue={vi.fn()}
        setNotice={setNotice}
        run={vi.fn(async () => {})}
        busy={false}
      />,
    );

  async function pressAndRelease() {
    fireEvent.click(screen.getByRole("button", { name: "Start listening" }));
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
      const { engines } = installFakeSpeech(true);
      const setValue = vi.fn();
      const run = vi.fn(async () => {});
      render(
        <CommandBarVoice
          setValue={setValue}
          setNotice={vi.fn()}
          run={run}
          busy={false}
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Start listening" }));
      act(() => engines[0]?.hear("open settings"));
      fireEvent.click(screen.getByRole("button", { name: "Stop listening" }));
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
      const { engines } = installFakeSpeech(true);
      mount();
      fireEvent.click(screen.getByRole("button", { name: "Start listening" }));
      act(() => engines[0]?.fail("not-allowed"));
      await expectInTray("Microphone permission is blocked for this site.");
      expect(
        screen.getByRole("img", {
          name: "Microphone permission is blocked for this site.",
        }),
      ).toBeTruthy();
      expect(document.querySelector(".status-mark")?.className).toContain(
        "status-mark--err",
      );
    });

    it("sends an engine that never started to the tray, with a mark", async () => {
      installFakeSpeech(false);
      mount();
      await pressAndRelease();
      await expectInTray("Speech engine never started");
      expect(
        screen.getByRole("img", { name: /^Speech engine never started/ }),
      ).toBeTruthy();
    });

    it("keeps the speak-again guidance in the status line, not the tray", async () => {
      installFakeSpeech(true);
      const setNotice = vi.fn();
      mount(setNotice);
      await pressAndRelease();
      await waitFor(() =>
        expect(setNotice).toHaveBeenCalledWith(
          "No speech heard. Allow the mic, speak while it is lit, then tap again.",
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

  describe("CommandBar with voice input", () => {
    it("uses the same local focus path from speech and keyboard without asking a model", async () => {
      const { engines } = installFakeSpeech(true);
      const interpret = vi.fn(async () => ({
        source: "none" as const,
        reason: "No match",
      }));
      release = registerContributionForTest("command-assist", {
        id: "test-model",
        order: 0,
        interpret,
        Voice: CommandBarVoice,
      });
      render(
        <MemoryRouter>
          <CommandBar />
          <button type="button">Add item</button>
        </MemoryRouter>,
      );
      const field = screen.getByRole("combobox");
      const add = screen.getByRole("button", { name: "Add item" });
      fireEvent.click(screen.getByRole("button", { name: "Start listening" }));
      act(() => engines[0]?.hear("focus Add item"));
      fireEvent.click(screen.getByRole("button", { name: "Stop listening" }));
      await waitFor(() => expect(document.activeElement).toBe(add));
      act(() => field.focus());
      fireEvent.change(field, { target: { value: "/focus add item" } });
      fireEvent.submit(field);
      expect(document.activeElement).toBe(add);
      expect(interpret).not.toHaveBeenCalled();
    });

    it("restores a typed draft after cancellation and settles a spoken link exactly once on Enter", async () => {
      const { engines } = installFakeSpeech(true);
      const interpret = vi.fn(async () => ({
        source: "none" as const,
        reason: "no match",
      }));
      release = registerContributionForTest("command-assist", {
        id: "test-model",
        order: 0,
        interpret,
        Voice: CommandBarVoice,
      });
      render(
        <MemoryRouter
          initialEntries={["/OpenSesame/vault"]}
          basename="/OpenSesame"
        >
          <CommandBar />
          <RouteProbe />
          <a href="/OpenSesame/vault/new">New item</a>
        </MemoryRouter>,
      );
      const field = screen.getByRole<HTMLInputElement>("combobox");
      fireEvent.change(field, { target: { value: "draft" } });
      fireEvent.click(screen.getByRole("button", { name: "Start listening" }));
      act(() => engines[0]?.hear("wrong"));
      fireEvent.keyDown(window, { key: "Escape" });
      expect(field.value).toBe("draft");
      fireEvent.click(screen.getByRole("button", { name: "Start listening" }));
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
      const { engines } = installFakeSpeech(true);
      const interpret = vi.fn();
      release = registerContributionForTest("command-assist", {
        id: "test-model",
        order: 0,
        interpret,
        Voice: CommandBarVoice,
      });
      render(
        <MemoryRouter>
          <CommandBar />
        </MemoryRouter>,
      );
      const field = screen.getByRole<HTMLInputElement>("combobox");
      fireEvent.change(field, { target: { value: "unfinished" } });
      fireEvent.click(screen.getByRole("button", { name: "Start listening" }));
      act(() => engines[0]?.hear("/search "));
      expect(screen.queryByRole("listbox")).toBeNull();
      expect(screen.getByRole("status").textContent).toContain("Listening");
      fireEvent.click(screen.getByRole("button", { name: "Cancel listening" }));
      expect(engines[0]?.aborted).toBe(true);
      expect(interpret).not.toHaveBeenCalled();
      expect(field.value).toBe("unfinished");
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Start listening" }),
      );
    });

    it("keeps one live push-to-talk while interim words re-render the bar", () => {
      const { engines } = installFakeSpeech(true);
      release = registerContributionForTest("command-assist", {
        id: "test-model",
        order: 0,
        interpret: async () => ({ source: "none", reason: "Empty command." }),
        Voice: CommandBarVoice,
      });
      render(
        <MemoryRouter>
          <CommandBar />
        </MemoryRouter>,
      );
      fireEvent.click(screen.getByRole("button", { name: "Start listening" }));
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
