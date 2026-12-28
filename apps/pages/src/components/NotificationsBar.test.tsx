import { setDesktopRinging } from "@opensesame/app-core/lib/notice-toast.js";
import {
  clearNotices,
  pushNotice,
  setStatusNotice,
} from "@opensesame/app-core/lib/notices.js";
import {
  listQueuedTutorials,
  queueTutorial,
} from "@opensesame/app-core/lib/tutorial-queue.js";
import { postQueuedTutorialNotice } from "@opensesame/app-core/lib/tutorial-queue-present.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { createItem } from "@opensesame/vault-core";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { withPassword } from "../sections/vault/account.test-support.js";
import {
  NotificationsBar,
  notificationsBarDependencies,
} from "./NotificationsBar.js";

const beginSignIn = vi.fn();
const openProviders = vi.fn();
type Chosen = ReturnType<typeof notificationsBarDependencies.chosenUpstream>;
const PROVIDER: Chosen = {
  id: "acme",
  displayName: "Acme",
  issuer: "https://idp.acme.example",
  accountKind: "Acme",
};
const defaultUseVault = notificationsBarDependencies.useVault;
Object.assign(notificationsBarDependencies, {
  beginSignIn,
  openProviders,
});

afterEach(() => {
  cleanup();
  clearNotices();
  beginSignIn.mockReset();
  openProviders.mockReset();
  notificationsBarDependencies.useVault = defaultUseVault;
});

describe("NotificationsBar", () => {
  it("stays quiet when nothing is waiting", () => {
    render(
      <MemoryRouter>
        <NotificationsBar />
      </MemoryRouter>,
    );
    expect(
      screen.getByRole("button", { name: "Notifications — none" }),
    ).toBeTruthy();
  });

  it("dismisses old tutorial reminders together without clearing other notices", async () => {
    for (const id of ["vault.lock", "settings.danger.review"]) {
      queueTutorial(id, { title: "Tutorial" });
      postQueuedTutorialNotice(id);
    }
    setStatusNotice({
      id: "other",
      title: "Other notice",
      tone: "info",
      body: "Unrelated.",
    });
    render(
      <MemoryRouter>
        <NotificationsBar form="panel" />
      </MemoryRouter>,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Dismiss all tutorial reminders" }),
    );
    await vi.waitFor(() => expect(listQueuedTutorials()).toEqual([]));
    expect(
      screen.queryByRole("button", { name: "Resume walkthrough" }),
    ).toBeNull();
    expect(screen.getByText("Other notice")).toBeTruthy();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Close");
  });

  it("shows a pending guest claim and can start the claim sign-in", () => {
    notificationsBarDependencies.chosenUpstream = () => PROVIDER;
    pushNotice({
      kind: "guest_claim",
      title: "Claim this guest session",
      body: "Complete the claim ceremony.",
      userCode: "WORD-WORD",
    });
    render(
      <MemoryRouter>
        <NotificationsBar />
      </MemoryRouter>,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Notifications — 1 pending" }),
    );
    expect(screen.getByRole("dialog", { name: "Notifications" })).toBeTruthy();
    expect(screen.getByText("WORD-WORD")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sign in to claim" }));
    expect(beginSignIn).toHaveBeenCalledTimes(1);
  });

  it("sends a guest claim to the providers where none is set up", () => {
    notificationsBarDependencies.chosenUpstream = () => null;
    pushNotice({
      kind: "guest_claim",
      title: "Claim this guest session",
      body: "Complete the claim ceremony.",
      userCode: "WORD-WORD",
    });
    render(
      <MemoryRouter>
        <NotificationsBar />
      </MemoryRouter>,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Notifications — 1 pending" }),
    );
    expect(screen.getByRole("dialog", { name: "Notifications" })).toBeTruthy();
    expect(screen.getByText("WORD-WORD")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sign in to claim" }));
    expect(beginSignIn).not.toHaveBeenCalled();
    expect(openProviders).toHaveBeenCalledTimes(1);
  });

  it("keeps password-health findings in the global notifications panel", () => {
    const login = withPassword(createItem("account"), "letmein");
    notificationsBarDependencies.useVault = () => ({
      ...vaultStore.getSnapshot(),
      items: [login],
    });
    render(
      <MemoryRouter>
        <NotificationsBar />
      </MemoryRouter>,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Notifications — 1 pending" }),
    );
    expect(screen.getByText("1 of 1 passwords need attention.")).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Review passwords" })
        .getAttribute("href"),
    ).toBe("/vault/health");
  });

  it("shows a status notice with its retry, repair, and dismiss actions", async () => {
    const retry = vi.fn();
    setStatusNotice({
      id: "host-down",
      tone: "warn",
      title: "Service unavailable",
      body: "Authorization needs a connection.",
      ceremony: "identity",
      ceremonyLabel: "Repair the Identity connection",
      retry,
      retryLabel: "Try again",
    });
    render(
      <MemoryRouter>
        <NotificationsBar />
      </MemoryRouter>,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Notifications — 1 pending" }),
    );
    expect(screen.getByText("Service unavailable")).toBeTruthy();
    expect(screen.getByText("Authorization needs a connection.")).toBeTruthy();
    // Repair opens the Identity ceremony in place — never a route change —
    // and carries the notice's own label, not the generic fallback.
    expect(screen.queryByRole("link")).toBeNull();
    expect(
      await screen.findByRole("button", {
        name: "Repair the Identity connection",
      }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText("Service unavailable")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Notifications — none" }),
    ).toBeTruthy();
  });

  it("closes before an act that opens a sheet of its own, and stays for one that does not", () => {
    const opened = vi.fn();
    const done = vi.fn();
    setStatusNotice({
      id: "storage",
      tone: "warn",
      title: "This vault lives only in this browser",
      body: "Export an encrypted copy.",
      act: { label: "Export a copy", icon: "export", opens: true, run: opened },
    });
    setStatusNotice({
      id: "legacy",
      tone: "info",
      title: "Legacy identity is on",
      body: "It can be turned off.",
      act: { label: "Turn off", run: done },
    });
    render(
      <MemoryRouter>
        <NotificationsBar />
      </MemoryRouter>,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Notifications — 2 pending" }),
    );
    // An act done in place leaves the tray where it is.
    fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
    expect(done).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("dialog")).toBeTruthy();
    // Two sheets would both trap Tab: the tray gives way to the one it opens.
    fireEvent.click(screen.getByRole("button", { name: "Export a copy" }));
    expect(opened).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("announces an error-tone status notice as an alert", () => {
    setStatusNotice({
      id: "connections-load",
      tone: "err",
      title: "Connections could not load",
      body: "fetch failed",
    });
    render(
      <MemoryRouter>
        <NotificationsBar />
      </MemoryRouter>,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Notifications — 1 pending" }),
    );
    expect(screen.getByRole("alert").textContent).toMatch(
      /Connections could not load/,
    );
  });

  it("moves focus into the sheet on open and back to the bell on close", () => {
    render(
      <MemoryRouter>
        <NotificationsBar />
      </MemoryRouter>,
    );
    const bell = screen.getByRole("button", { name: "Notifications — none" });
    bell.focus();
    fireEvent.click(bell);
    const sheet = screen.getByRole("dialog", { name: "Notifications" });
    expect(sheet.contains(document.activeElement)).toBe(true);
    const close = screen.getAllByRole("button", { name: "Close" }).at(-1);
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(window, { key: "Tab" });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(bell);
  });
});

describe("an arrival that a toast or a desktop ring already announced", () => {
  function setHidden(hidden: boolean) {
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => hidden,
    });
  }

  afterEach(() => {
    setHidden(false);
    setDesktopRinging(false);
  });

  it("does not also open the sheet while the person is here", () => {
    render(
      <MemoryRouter>
        <NotificationsBar />
      </MemoryRouter>,
    );
    act(() => {
      pushNotice({
        kind: "status",
        tone: "err",
        title: "Host unreachable",
        body: "Retry when it is back.",
      });
    });
    expect(screen.queryByRole("dialog", { name: "Notifications" })).toBeNull();
  });

  it("opens the sheet when away with desktop off, so it is there on return", () => {
    setHidden(true);
    render(
      <MemoryRouter>
        <NotificationsBar />
      </MemoryRouter>,
    );
    act(() => {
      pushNotice({
        kind: "status",
        tone: "err",
        title: "Host unreachable",
        body: "Retry when it is back.",
      });
    });
    expect(screen.getByRole("dialog", { name: "Notifications" })).toBeTruthy();
  });
});
