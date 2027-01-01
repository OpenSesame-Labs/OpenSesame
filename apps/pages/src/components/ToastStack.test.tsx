import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  registerDraftSaver,
  resetDirtyEdits,
} from "@opensesame/app-core/lib/dirty-edit.js";
import {
  type ToastMessage,
  setDesktopRinging,
  showToast,
} from "@opensesame/app-core/lib/notice-toast.js";
import {
  appendStatusNotice,
  clearNotices,
  listNotices,
  pushNotice,
} from "@opensesame/app-core/lib/notices.js";
/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { Link, MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeMediaQueryList } from "../lib/use-narrow.test-support.js";
import { TOAST_LIMIT, TOAST_MS, ToastStack } from "./ToastStack.js";

const css = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "..", "styles.css"),
  "utf8",
);

function rule(selector: string): string {
  const start = css.indexOf(`\n${selector} {`);
  if (start < 0) throw new Error(`no ${selector} rule`);
  return css.slice(start, css.indexOf("}", start));
}

const made: FakeNotification[] = [];

class FakeNotification {
  static permission: NotificationPermission = "granted";
  closed = false;
  onclick: (() => void) | null = null;
  constructor(
    public title: string,
    public options: NotificationOptions,
  ) {
    made.push(this);
  }
  close() {
    this.closed = true;
  }
}

const setHidden = (hidden: boolean) =>
  vi.spyOn(document, "hidden", "get").mockReturnValue(hidden);

function viewport(phone: boolean) {
  const narrow = new FakeMediaQueryList("(max-width: 900px)", phone);
  vi.stubGlobal("matchMedia", () => narrow);
  return narrow;
}
function renderStack(route = "/", inlineSeat?: HTMLElement) {
  return render(
    <MemoryRouter initialEntries={[route]}>
      {route === "/vault?f=all" && <Link to="/vault/new">Open editor</Link>}
      {route !== "/" && (
        <Link to={route === "/vault/new" ? "/vault" : route}>Back to list</Link>
      )}
      <ToastStack inlineSeat={inlineSeat} />
    </MemoryRouter>,
  );
}
const back = () =>
  fireEvent.click(screen.getByRole("link", { name: "Back to list" }));
const backup: ToastMessage = {
  id: "offer",
  tone: "info",
  title: "Set up a backup",
  body: "An offer.",
  sticky: true,
};
const failed: ToastMessage = {
  id: "save-failed",
  tone: "err",
  title: "Save failed",
  body: "The form still needs a name.",
};
function show(...messages: ToastMessage[]) {
  act(() => {
    for (const message of messages) showToast(message);
  });
}
function expectInTray(id: string) {
  expect(listNotices().some((notice) => notice.id === id)).toBe(true);
}

function arrive(title: string, body = "Something happened.") {
  act(() => {
    pushNotice({ kind: "status", tone: "info", title, body });
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setDesktopRinging(false);
  vi.useRealTimers();
  resetDirtyEdits();
  clearNotices();
  vi.unstubAllGlobals();
});

describe("ToastStack", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    made.length = 0;
    vi.stubGlobal("Notification", FakeNotification);
    FakeNotification.permission = "granted";
    setHidden(false);
    setDesktopRinging(false);
  });

  it("is one polite live region, drawn before anything arrives", () => {
    renderStack();
    const region = screen.getByRole("status");
    expect(region.getAttribute("aria-live")).toBe("polite");
    expect(region.textContent).toBe("");
  });

  it("is a fixed overlay, not a grid row that resizes the frame", () => {
    const toasts = rule(".toasts");
    expect(toasts).toMatch(/position:\s*fixed/);
    expect(toasts).toMatch(/z-index:\s*\d+/);
    expect(toasts).toMatch(/pointer-events:\s*none/);
    expect(toasts).not.toMatch(/grid-area/);
    expect(rule(".toast")).toMatch(/pointer-events:\s*auto/);
    expect(rule(".app")).not.toContain("toasts");
  });

  it("moves clear of the phone Add button on the vault list and back for the editor", () => {
    const dismissed = vi.fn();
    viewport(true);
    renderStack("/vault?f=all");
    const status = () => screen.getByRole("status").className;
    expect(status()).toContain("toasts--vault-list");
    const body = "An offer remains available in the notice tray.";
    show({ ...backup, body, onDismiss: dismissed });
    expect(screen.getByText("Set up a backup")).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "Open editor" }));
    expect(status()).not.toContain("toasts--vault-list");
    expect(status()).toContain("toasts--vault-editor");
    expect(screen.queryByText("Set up a backup")).toBeNull();
    expect(dismissed).not.toHaveBeenCalled();
    act(() => {
      appendStatusNotice({
        id: "recommend.backup",
        tone: "info",
        title: "Back up the vault",
        body: "A recommendation stays in the tray.",
        act: { label: "Set up", worded: true, run: vi.fn() },
      });
    });
    expect(screen.queryByText("Back up the vault")).toBeNull();
    expectInTray("recommend.backup");
    show(failed);
    expect(screen.getByText("Save failed")).toBeTruthy();
    back();
    expect(screen.getByText("Set up a backup")).toBeTruthy();
    expect(screen.queryByText("Back up the vault")).toBeNull();
    expectInTray("recommend.backup");
    expect(dismissed).not.toHaveBeenCalled();
  });

  it("retains desktop offers in the editor and responds to a width change", () => {
    const narrow = viewport(false);
    renderStack("/vault/new");
    show(backup);
    expect(screen.getByText("Set up a backup")).toBeTruthy();
    act(() => narrow.set(true));
    expect(screen.queryByText("Set up a backup")).toBeNull();
    act(() => narrow.set(false));
    expect(screen.getByText("Set up a backup")).toBeTruthy();
  });

  it("holds in-flow recommendations while the phone editor is open", () => {
    const dismissed = vi.fn();
    viewport(true);
    const seat = document.createElement("div");
    document.body.append(seat);
    try {
      renderStack("/vault/new", seat);
      show({ ...backup, onDismiss: dismissed }, failed);
      expect(screen.queryByText("Recommendation: Set up a backup")).toBeNull();
      expect(screen.getByText("Save failed")).toBeTruthy();
      back();
      expect(screen.getByText("Recommendation: Set up a backup")).toBeTruthy();
      expect(dismissed).not.toHaveBeenCalled();
    } finally {
      seat.remove();
    }
  });

  it("does not bring expired transient notices back after the editor closes", () => {
    viewport(true);
    renderStack("/vault/new");
    const offer = (id: string) => ({ ...backup, id, title: id, body: id });
    show(offer("one"), offer("two"), {
      id: "transient",
      tone: "err",
      title: "Temporary error",
      body: "Please retry.",
    });
    expect(screen.getByText("Temporary error")).toBeTruthy();
    back();
    expect(screen.queryByText("Temporary error")).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: /dismiss/i })[0]);
    expect(screen.queryByText("Temporary error")).toBeNull();
  });

  it("says an arrival in front of the person, in the notice's own words", () => {
    renderStack();
    arrive("Guest session", "Sign in to claim it.");
    const toast = screen.getByRole("status");
    expect(toast.textContent).toContain("Guest session");
    expect(toast.textContent).toContain("Sign in to claim it.");
    expect(made).toHaveLength(0);
  });

  it("goes after its time unless the person is still reading it", () => {
    renderStack();
    arrive("Saved");
    act(() => vi.advanceTimersByTime(TOAST_MS - 1));
    expect(screen.getByText("Saved")).toBeTruthy();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByText("Saved")).toBeNull();
  });

  it("holds while a pointer rests on it, then gives back the time it had left", () => {
    renderStack();
    arrive("Held");
    const card = screen.getByText("Held").closest("article");
    if (!card) throw new Error("no toast card");
    act(() => vi.advanceTimersByTime(TOAST_MS / 2));
    fireEvent.pointerEnter(card);
    act(() => vi.advanceTimersByTime(TOAST_MS * 3));
    expect(screen.getByText("Held")).toBeTruthy();
    fireEvent.pointerLeave(card);
    act(() => vi.advanceTimersByTime(TOAST_MS / 2 - 1));
    expect(screen.getByText("Held")).toBeTruthy();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByText("Held")).toBeNull();
  });

  it("dismisses on its key; the tray keeps the notice", () => {
    renderStack();
    arrive("Gone");
    fireEvent.click(
      screen.getByRole("button", { name: "Dismiss notification: Gone" }),
    );
    expect(screen.queryByText("Gone")).toBeNull();
  });

  it("shows at most the limit at once, the newest", () => {
    renderStack();
    for (let index = 1; index <= TOAST_LIMIT + 1; index += 1)
      arrive(`Notice ${index}`);
    expect(screen.queryByText("Notice 1")).toBeNull();
    expect(screen.getByText(`Notice ${TOAST_LIMIT + 1}`)).toBeTruthy();
  });

  it("shows a toast another part of the page sent through the bus", () => {
    renderStack();
    show({
      id: "req",
      tone: "warn",
      title: "Request waiting",
      body: "A request is waiting for you.",
    });
    expect(screen.getByText("Request waiting")).toBeTruthy();
  });

  it("rings the desktop once, and no toast, when away with desktop on", () => {
    setHidden(true);
    setDesktopRinging(true);
    renderStack();
    arrive("Guest session");
    expect(screen.queryByText("Guest session")).toBeNull();
    expect(made).toHaveLength(1);
    expect(made[0]?.title).toBe("Notice waiting");
    expect(made[0]?.options.tag).toMatch(/^opensesame-notice-/);
    expect(made[0]?.options.body).not.toContain("Guest");
  });

  it("leaves an offer in the tray when away, desktop on or not (ADR 0221)", () => {
    setHidden(true);
    setDesktopRinging(true);
    renderStack();
    act(() => {
      pushNotice({
        kind: "status",
        title: "Back this vault up",
        body: "Everything is only in this browser.",
        act: { label: "Set up", worded: true, run: () => undefined },
      });
    });
    expect(listNotices()).toHaveLength(1);
    expect(made).toHaveLength(0);
  });

  it("neither rings nor toasts when away with desktop off", () => {
    setHidden(true);
    setDesktopRinging(false);
    renderStack();
    arrive("Quiet");
    expect(screen.queryByText("Quiet")).toBeNull();
    expect(made).toHaveLength(0);
  });

  it("does not ring the desktop when the browser has not granted it", () => {
    setHidden(true);
    setDesktopRinging(true);
    FakeNotification.permission = "denied";
    renderStack();
    arrive("Denied");
    expect(made).toHaveLength(0);
  });
});

it("keeps persistent tray notices from covering a phone's controls", () => {
  viewport(true);
  renderStack();
  act(() => {
    appendStatusNotice({
      id: "recommend.backups",
      tone: "info",
      title: "Back up this vault",
      body: "Set up a backup.",
      act: { label: "Set up backups", worded: true, run: () => {} },
    });
  });
  expect(screen.queryByText("Back up this vault")).toBeNull();
  expectInTray("recommend.backups");
});

function fillQueue(source: "toast" | "tray") {
  const reset = {
    id: "reset",
    tone: "warn" as const,
    title: "Password reset needs you",
    body: "Continue the reset.",
  };
  for (const id of ["backup", "autofill"]) {
    const offer = {
      id,
      tone: "info" as const,
      title: `Offer ${id}`,
      body: "A recommendation.",
    };
    if (source === "toast") showToast({ ...offer, sticky: true });
    else
      appendStatusNotice({
        ...offer,
        act: { label: "Set up", worded: true, run: () => {} },
      });
  }
  if (source === "toast") showToast(reset);
  else appendStatusNotice(reset);
}

it("still announces new notices when hidden offers fill the phone stack", () => {
  viewport(true);
  renderStack();
  act(() => fillQueue("tray"));
  expect(screen.queryByText("Offer backup")).toBeNull();
  expect(screen.queryByText("Offer autofill")).toBeNull();
  expect(screen.getByText("Password reset needs you")).toBeTruthy();
});

it("shows notices during editing even when deferred offers fill the queue", () => {
  renderStack();
  let closeEditor = () => {};
  act(() => {
    closeEditor = registerDraftSaver("editor", () => true);
    fillQueue("toast");
  });
  expect(screen.queryByText("Offer backup")).toBeNull();
  expect(screen.getByText("Password reset needs you")).toBeTruthy();
  act(() => closeEditor());
  expect(document.querySelectorAll(".toast").length).toBeLessThanOrEqual(2);
});
