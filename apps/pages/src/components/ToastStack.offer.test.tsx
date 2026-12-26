/** @vitest-environment jsdom */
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
import { TOAST_MS, ToastStack, withinLimit } from "./ToastStack.js";

function renderStack() {
  return render(
    <MemoryRouter>
      <ToastStack />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  clearNotices();
  vi.useRealTimers();
});

describe("an offer toast (ADR 0221)", () => {
  it("stays until it is answered", () => {
    renderStack();
    act(() => {
      showToast({
        id: "offer",
        tone: "info",
        title: "Tour Settings: General",
        body: "New here?",
        sticky: true,
        choice: { label: "Show me", run: () => {} },
      });
    });
    act(() => {
      vi.advanceTimersByTime(TOAST_MS * 5);
    });
    expect(screen.getByText("Tour Settings: General")).toBeTruthy();
    expect(
      screen.getByText("Tour Settings: General").closest("article")?.className,
    ).toContain("toast--offer");
  });

  it("runs its worded key and leaves", () => {
    const run = vi.fn();
    const onDismiss = vi.fn();
    renderStack();
    act(() => {
      showToast({
        id: "offer",
        tone: "info",
        title: "Add your first password",
        body: "New here?",
        sticky: true,
        choice: { label: "Show me", run },
        onDismiss,
      });
    });
    fireEvent.click(screen.getByRole("button", { name: "Show me" }));
    expect(run).toHaveBeenCalledTimes(1);
    expect(onDismiss).not.toHaveBeenCalled();
    expect(screen.queryByText("Add your first password")).toBeNull();
  });

  it("tells whoever showed it that it was dismissed", () => {
    const run = vi.fn();
    const onDismiss = vi.fn();
    renderStack();
    act(() => {
      showToast({
        id: "offer",
        tone: "info",
        title: "Export the vault",
        body: "New here?",
        sticky: true,
        choice: { label: "Show me", run },
        onDismiss,
      });
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Dismiss offer: Export the vault" }),
    );
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled();
    expect(screen.queryByText("Export the vault")).toBeNull();
  });

  it("is taken back without counting as a dismissal", () => {
    const onDismiss = vi.fn();
    renderStack();
    act(() => {
      showToast({
        id: "offer",
        tone: "info",
        title: "Lock the vault",
        body: "New here?",
        sticky: true,
        onDismiss,
      });
    });
    act(() => hideToast("offer"));
    expect(screen.queryByText("Lock the vault")).toBeNull();
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("an ordinary echo still leaves on the clock, with no worded key", () => {
    renderStack();
    act(() => {
      showToast({ id: "echo", tone: "info", title: "Saved", body: "Done." });
    });
    expect(screen.queryByRole("button", { name: "Show me" })).toBeNull();
    act(() => {
      vi.advanceTimersByTime(TOAST_MS + 10);
    });
    expect(screen.queryByText("Saved")).toBeNull();
  });
});

describe("where the keyboard is left", () => {
  function stackBesideAKey() {
    return render(
      <MemoryRouter>
        <button type="button">Save item</button>
        <ToastStack />
      </MemoryRouter>,
    );
  }

  it("hands focus back when a card's key is pressed from the keyboard", () => {
    stackBesideAKey();
    const page = screen.getByRole("button", { name: "Save item" });
    page.focus();
    act(() => {
      showToast({
        id: "recommend",
        tone: "info",
        title: "Check passwords against known breaches",
        body: "Only five characters of a hash leave this device.",
        sticky: true,
        choice: { label: "Turn on breach checks", run: () => {} },
      });
    });
    const key = screen.getByRole("button", { name: "Turn on breach checks" });
    key.focus();
    fireEvent.click(key);
    // The key went with its card; focus is not left on the document.
    expect(document.activeElement).toBe(page);
  });

  it("hands focus back from Dismiss too", () => {
    stackBesideAKey();
    const page = screen.getByRole("button", { name: "Save item" });
    page.focus();
    act(() => {
      showToast({ id: "echo", tone: "info", title: "Saved", body: "Done." });
    });
    const dismiss = screen.getByRole("button", {
      name: "Dismiss notification: Saved",
    });
    dismiss.focus();
    fireEvent.click(dismiss);
    expect(document.activeElement).toBe(page);
  });

  it.each(["hide", "tray"])(
    "hands focus back when a focused toast is removed by %s",
    (source) => {
      stackBesideAKey();
      const page = screen.getByRole("button", { name: "Save item" });
      page.focus();
      act(() => {
        appendStatusNotice({
          id: "echo",
          tone: "info",
          title: "Saved",
          body: "Done.",
        });
      });
      screen
        .getByRole("button", { name: "Dismiss notification: Saved" })
        .focus();
      act(() => {
        if (source === "hide") hideToast("echo");
        else dismissNotice("echo");
      });
      expect(document.activeElement).toBe(page);
    },
  );

  it("does not steal focus when a toast is removed after the person moves on", () => {
    stackBesideAKey();
    const page = screen.getByRole("button", { name: "Save item" });
    act(() => {
      showToast({ id: "echo", tone: "info", title: "Saved", body: "Done." });
    });
    screen.getByRole("button", { name: "Dismiss notification: Saved" }).focus();
    page.focus();
    act(() => hideToast("echo"));
    expect(document.activeElement).toBe(page);
  });

  it("moves nothing when the card leaves by itself", () => {
    stackBesideAKey();
    const page = screen.getByRole("button", { name: "Save item" });
    act(() => {
      showToast({ id: "echo", tone: "info", title: "Saved", body: "Done." });
    });
    act(() => {
      vi.advanceTimersByTime(TOAST_MS + 10);
    });
    expect(document.activeElement).not.toBe(page);
  });
});

describe("the limit, with offers on screen", () => {
  const echo = (id: string): ToastMessage => ({
    id,
    tone: "info",
    title: id,
    body: "Done.",
  });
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
