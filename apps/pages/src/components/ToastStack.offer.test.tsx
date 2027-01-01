/** @vitest-environment jsdom */
import {
  registerDraftSaver,
  resetDirtyEdits,
} from "@opensesame/app-core/lib/dirty-edit.js";
import {
  type ToastMessage,
  hideToast,
  showToast,
} from "@opensesame/app-core/lib/notice-toast.js";
import {
  appendStatusNotice,
  clearNotices,
  dismissNotice,
} from "@opensesame/app-core/lib/notices.js";
import type { GuideRuntimeSnapshot } from "@opensesame/guide-runtime";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import * as fc from "fast-check";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SupportContext } from "../tutorial/support-context.js";
import { stubSupportController } from "../tutorial/support-controller.test-support.js";
import { TOAST_MS, ToastStack, withinLimit } from "./ToastStack.js";

function renderStack(key = false) {
  return render(
    <MemoryRouter>
      {key && <button type="button">Save item</button>}
      <ToastStack />
    </MemoryRouter>,
  );
}

const button = (name: string) => screen.getByRole("button", { name });
const saved = {
  id: "echo",
  tone: "info" as const,
  title: "Saved",
  body: "Done.",
};
const show = (toast: ToastMessage) => act(() => showToast(toast));
const advance = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  resetDirtyEdits();
  clearNotices();
  vi.useRealTimers();
});

describe("an offer toast (ADR 0221)", () => {
  function offer(title: string, withChoice = true) {
    renderStack();
    const run = vi.fn();
    const onDismiss = vi.fn();
    const choice = withChoice ? { label: "Show me", run } : undefined;
    show({
      id: "offer",
      tone: "info",
      title,
      body: "New here?",
      sticky: true,
      choice,
      onDismiss,
    });
    return { run, onDismiss };
  }

  it("stays until it is answered", () => {
    offer("Tour Settings: General");
    advance(TOAST_MS * 5);
    const title = screen.getByText("Tour Settings: General");
    expect(title).toBeTruthy();
    expect(title.closest("article")?.className).toContain("toast--offer");
  });

  it("runs its worded key and leaves", () => {
    const { run, onDismiss } = offer("Add your first password");
    fireEvent.click(button("Show me"));
    expect(run).toHaveBeenCalledTimes(1);
    expect(onDismiss).not.toHaveBeenCalled();
    expect(screen.queryByText("Add your first password")).toBeNull();
  });

  it("tells whoever showed it that it was dismissed", () => {
    const { run, onDismiss } = offer("Export the vault");
    fireEvent.click(button("Dismiss offer: Export the vault"));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled();
    expect(screen.queryByText("Export the vault")).toBeNull();
  });

  it("is taken back without counting as a dismissal", () => {
    const { onDismiss } = offer("Lock the vault", false);
    act(() => hideToast("offer"));
    expect(screen.queryByText("Lock the vault")).toBeNull();
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("an ordinary echo still leaves on the clock, with no worded key", () => {
    renderStack();
    show(saved);
    expect(screen.queryByRole("button", { name: "Show me" })).toBeNull();
    advance(TOAST_MS + 10);
    expect(screen.queryByText("Saved")).toBeNull();
  });
});

describe("where the keyboard is left", () => {
  const dismiss = () => button("Dismiss notification: Saved");
  function stackBesideAKey(focused = false) {
    renderStack(true);
    const page = button("Save item");
    if (focused) page.focus();
    return page;
  }
  function press(key: HTMLElement) {
    key.focus();
    fireEvent.click(key);
  }

  it("hands focus back when a card's key is pressed from the keyboard", () => {
    const page = stackBesideAKey(true);
    show({
      id: "recommend",
      tone: "info",
      title: "Check passwords against known breaches",
      body: "Only five characters of a hash leave this device.",
      sticky: true,
      choice: { label: "Turn on breach checks", run: () => {} },
    });
    press(button("Turn on breach checks"));
    expect(document.activeElement).toBe(page);
  });

  it("hands focus back from Dismiss too", () => {
    const page = stackBesideAKey(true);
    show(saved);
    press(dismiss());
    expect(document.activeElement).toBe(page);
  });

  it.each(["hide", "tray"])(
    "hands focus back when a focused toast is removed by %s",
    (source) => {
      const page = stackBesideAKey(true);
      act(() => {
        appendStatusNotice(saved);
      });
      dismiss().focus();
      act(() => {
        if (source === "hide") hideToast("echo");
        else dismissNotice("echo");
      });
      expect(document.activeElement).toBe(page);
    },
  );

  it("does not steal focus when a toast is removed after the person moves on", () => {
    const page = stackBesideAKey();
    show(saved);
    dismiss().focus();
    page.focus();
    act(() => hideToast("echo"));
    expect(document.activeElement).toBe(page);
  });

  it("moves nothing when the card leaves by itself", () => {
    const page = stackBesideAKey();
    show(saved);
    advance(TOAST_MS + 10);
    expect(document.activeElement).not.toBe(page);
  });
});

describe("the limit, with offers on screen", () => {
  const echo = (id: string): ToastMessage => ({ ...saved, id, title: id });
  const offer = (id: string): ToastMessage => ({ ...echo(id), sticky: true });
  const ids = (toasts: readonly ToastMessage[]) => toasts.map((t) => t.id);

  it("an echo makes room by leaving, never an unanswered offer", () => {
    expect(ids(withinLimit([offer("tour"), echo("a")], echo("b")))).toEqual([
      "tour",
      "b",
    ]);
    expect(ids(withinLimit([echo("a"), offer("tour")], echo("b")))).toEqual([
      "tour",
      "b",
    ]);
  });

  it("with the stack full of offers, a new echo is the one left to the tray", () => {
    expect(
      ids(withinLimit([offer("tour"), offer("recommend")], echo("a"))),
    ).toEqual(["tour", "recommend"]);
  });

  it("keeps every unanswered offer when the usual stack limit is full", () => {
    expect(
      ids(withinLimit([offer("one"), offer("two")], offer("three"))),
    ).toEqual(["one", "two", "three"]);
  });

  it("keeps an offer on screen while echoes come and go", () => {
    renderStack();
    act(() => {
      showToast({ ...offer("tour"), title: "Tour Settings: General" });
      showToast(echo("first"));
      showToast(echo("second"));
    });
    expect(screen.getByText("Tour Settings: General")).toBeTruthy();
    expect(screen.queryByText("first")).toBeNull();
    expect(screen.getByText("second")).toBeTruthy();
  });

  it("preserves read echoes, offers, and existing order through generated arrivals", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            id: fc.integer({ min: 0, max: 5 }),
            sticky: fc.boolean(),
            readFirst: fc.boolean(),
            readSecond: fc.boolean(),
          }),
          { minLength: 1, maxLength: 30 },
        ),
        (arrivals) => {
          let shown: ToastMessage[] = [];
          for (const step of arrivals) {
            const echoes = shown.filter((item) => !item.sticky);
            const reading = new Set(
              echoes
                .filter((_, index) =>
                  index === 0 ? step.readFirst : step.readSecond,
                )
                .map((item) => item.id),
            );
            const id = `${step.sticky ? "offer" : "echo"}-${step.id}`;
            const next = withinLimit(
              shown,
              step.sticky ? offer(id) : echo(id),
              {
                reading,
                inlineOffers: true,
              },
            );
            const nextIds = ids(next);
            expect(
              next.filter((item) => !item.sticky).length,
            ).toBeLessThanOrEqual(2);
            for (const item of shown.filter(
              (item) => item.sticky || reading.has(item.id),
            ))
              expect(nextIds).toContain(item.id);
            expect(nextIds.filter((item) => ids(shown).includes(item))).toEqual(
              ids(shown).filter((item) => nextIds.includes(item)),
            );
            shown = next;
          }
        },
      ),
      { seed: 221126, numRuns: 100 },
    );
  });
});

describe("a recommendation's echo", () => {
  it("draws the notice's worded act as its key", () => {
    const run = vi.fn();
    renderStack();
    act(() => {
      appendStatusNotice({
        id: "recommend.backups",
        tone: "info",
        title: "Back this vault up automatically",
        body: "Everything here lives in this browser.",
        open: {
          to: "/settings/integrations#integration-backups",
          label: "Set up backups",
        },
        act: { label: "Set up backups", worded: true, run },
      });
    });
    // It is a one-time prompt: it does not leave on the clock.
    act(() => {
      vi.advanceTimersByTime(TOAST_MS * 5);
    });
    // One key, not two: the route kept for a reload is the same answer.
    expect(
      screen.getAllByRole("button", { name: "Set up backups" }),
    ).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Set up backups" }));
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("leaves with its notice, answered or dismissed from the tray", () => {
    renderStack();
    act(() => {
      appendStatusNotice({
        id: "recommend.backups",
        tone: "info",
        title: "Back this vault up automatically",
        body: "Everything here lives in this browser.",
        act: { label: "Set up backups", worded: true, run: () => {} },
      });
    });
    expect(screen.getByText("Back this vault up automatically")).toBeTruthy();
    act(() => dismissNotice("recommend.backups"));
    expect(screen.queryByText("Back this vault up automatically")).toBeNull();
  });

  it("leaves an act that is not worded to the tray", () => {
    renderStack();
    act(() => {
      appendStatusNotice({
        id: "status.other",
        tone: "info",
        title: "Password reset",
        body: "Turn it on.",
        act: { label: "Settings", run: () => {} },
      });
    });
    expect(screen.getByText("Password reset")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Settings" })).toBeNull();
  });
});

it("defers an offer while an editor or tutorial needs its controls", () => {
  vi.useRealTimers();
  const { support, set } = stubSupportController("/vault");
  const guide: GuideRuntimeSnapshot = {
    status: "running",
    goal: "vault.item.first",
    index: 0,
    total: 1,
    runId: 1,
    message: null,
    error: null,
    tour: {
      step: 1,
      count: 1,
      kind: "narrate",
      message: "Create an account.",
      target: null,
      side: null,
      action: false,
      degraded: false,
      canBack: false,
    },
  };
  render(
    <MemoryRouter>
      <SupportContext.Provider value={support}>
        <ToastStack />
      </SupportContext.Provider>
    </MemoryRouter>,
  );
  const title = "Back up this vault";
  show({
    id: "backup-offer",
    tone: "info",
    title,
    body: "Set up a backup.",
    sticky: true,
  });
  const deferred = () => expect(screen.queryByText(title)).toBeNull();
  expect(screen.getByText(title)).toBeTruthy();
  let closeEditor = () => {};
  act(() => {
    closeEditor = registerDraftSaver("editor", () => true);
  });
  deferred();
  act(() => {
    set({ guide });
    closeEditor();
  });
  deferred();
  act(() => set({ guide: { ...guide, tour: null } }));
  deferred();
  act(() => set({ guide: null, guideReserved: true }));
  deferred();
  act(() => set({ guideReserved: false }));
  expect(screen.getByText(title)).toBeTruthy();
});
