/** @vitest-environment jsdom */
import type { Notice } from "@opensesame/app-core/lib/notices.js";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StatusNoticeCard } from "./StatusNoticeCard.js";

afterEach(() => cleanup());

const asked: Notice = {
  id: "recommend.security-checks",
  kind: "status",
  tone: "info",
  title: "Check passwords against known breaches",
  body: "Only five characters of a hash leave this device.",
  open: {
    to: "/settings/features#feature-security-checks",
    label: "Turn on breach checks",
  },
  act: { label: "Turn on breach checks", worded: true, run: () => {} },
  createdAt: "2026-11-10T00:00:00Z",
};

/** The same notice once its act has run in place: the outcome, no act. */
const answered: Notice = {
  ...asked,
  title: "Breach checks is on",
  body: "It can be switched off again in Settings, under Features.",
  open: {
    to: "/settings/features#feature-security-checks",
    label: "Open Breach checks settings",
  },
  act: undefined,
};

/** The act's own key: the second of the two that carry its label. */
function actKey(label: string): HTMLElement {
  const key = screen.getAllByRole("button", { name: label })[1];
  if (key === undefined) throw new Error(`no act key named ${label}`);
  return key;
}

type Placement = "page" | "tray" | "tray-with-close";

function card(notice: Notice, onOpen = vi.fn(), placement: Placement = "page") {
  const content = (
    <StatusNoticeCard
      notice={notice}
      onOpen={onOpen}
      wordedTray={placement === "page" ? undefined : true}
    />
  );
  return (
    <MemoryRouter>
      {placement === "tray-with-close" ? (
        <div role="dialog" aria-label="Notifications">
          <button type="button" aria-label="Close">
            Close
          </button>
          {content}
        </div>
      ) : (
        content
      )}
    </MemoryRouter>
  );
}

const button = (name: string) => screen.getByRole("button", { name });

function pressFromKeyboard(key: HTMLElement) {
  key.focus();
  fireEvent.click(key);
}

function choices(notice: Notice, placement: Placement = "page") {
  const onOpen = vi.fn();
  const show = (value: Notice) => card(value, onOpen, placement);
  const view = render(show(notice));
  return {
    onOpen,
    answer: () =>
      view.rerender(show({ ...notice, act: undefined, alt: undefined })),
  };
}

function pauseChoices(placement: Placement = "page") {
  const pause = vi.fn();
  const only = vi.fn();
  const label = "Pause all for this session";
  const view = choices(
    {
      id:
        placement === "tray"
          ? "tutorial.pause.session.no-close"
          : "tutorial.pause.session",
      kind: "status",
      tone: "warn",
      title: "Tutorials",
      body: "Pause the others for this session?",
      act: { label, worded: true, run: pause },
      alt: { label: "Only this one", worded: true, run: only },
      createdAt: "2026-11-18T00:00:00Z",
    },
    placement,
  );
  return { ...view, pause, only, key: button(label) };
}

function queuedChoice(label: string, alt?: Notice["alt"]) {
  const run = vi.fn();
  const view = choices({
    id: "tutorial.queue.vault.lock",
    kind: "status",
    tone: "info",
    title: "Lock the vault",
    body: "Queued.",
    act: { label, worded: true, opens: true, run },
    alt,
    createdAt: "2026-11-19T00:00:00Z",
  });
  return { ...view, run, key: button(label) };
}

describe("a tray card whose act works in place (ADR 0221)", () => {
  it("hands focus to the key the card still has once its act is answered", () => {
    const view = render(card(asked));
    pressFromKeyboard(actKey("Turn on breach checks"));
    // The outcome replaces the card; the pressed key goes with it.
    view.rerender(card(answered));
    expect(document.activeElement).toBe(button("Open Breach checks settings"));
  });

  it("moves nothing when the act was not pressed from the keyboard", () => {
    const view = render(card(asked));
    fireEvent.click(actKey("Turn on breach checks"));
    view.rerender(card(answered));
    expect(document.activeElement).toBe(document.body);
  });

  it("uses an icon for a single action even when echoed as a recommendation", () => {
    const { key, run, onOpen } = queuedChoice("Resume walkthrough");
    expect(key.className).toContain("icon-btn");
    expect(key.title).toBe("Resume walkthrough");
    expect(key.textContent).toBe("");
    expect(key.querySelector("svg")).toBeTruthy();
    pressFromKeyboard(key);
    expect(run).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("draws a worded pair as choice keys", () => {
    const { key, pause, only } = pauseChoices();
    expect(key.className).toContain("choice");
    fireEvent.click(key);
    fireEvent.click(button("Only this one"));
    expect(pause).toHaveBeenCalledTimes(1);
    expect(only).toHaveBeenCalledTimes(1);
  });

  it("lands focus on the tray Close key after a keyboard worded choice", async () => {
    const { key, onOpen } = pauseChoices("tray-with-close");
    pressFromKeyboard(key);
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    expect(document.activeElement).toBe(button("Close"));
    expect(onOpen).not.toHaveBeenCalled();
  });

  for (const { name, placement, landing } of [
    {
      name: "hands focus back to the page card after a keyboard worded choice",
      placement: "page",
      landing: () => button("Dismiss"),
    },
    {
      name: "does not hand focus back after a keyboard worded tray choice",
      placement: "tray",
      landing: () => document.body,
    },
  ] as const) {
    it(name, () => {
      const { key, onOpen, pause, answer } = pauseChoices(placement);
      pressFromKeyboard(key);
      expect(onOpen).not.toHaveBeenCalled();
      expect(pause).toHaveBeenCalledTimes(1);
      answer();
      expect(document.activeElement).toBe(landing());
    });
  }

  it("moves focus onto the page for a pointer worded choice on a page card", () => {
    const { key, onOpen, pause } = pauseChoices();
    // No focus first: a pointer press has no card to hand back to.
    fireEvent.click(key);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(pause).toHaveBeenCalledTimes(1);
  });

  it("leaves focus to the page for an act that opens it", () => {
    const onOpen = vi.fn();
    const opens: Notice = {
      ...asked,
      act: { label: "Set up backups", opens: true, run: () => {} },
    };
    const view = render(card(opens, onOpen));
    pressFromKeyboard(button("Set up backups"));
    expect(onOpen).toHaveBeenCalledTimes(1);
    view.rerender(card(answered));
    expect(document.activeElement).toBe(document.body);
  });

  it("does not hand focus back after a keyboard worded choice that opens", () => {
    const { key, run, onOpen, answer } = queuedChoice("Open settings", {
      label: "Stay here",
      worded: true,
      run: () => {},
    });
    pressFromKeyboard(key);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledTimes(1);
    answer();
    expect(document.activeElement).toBe(document.body);
  });
});
