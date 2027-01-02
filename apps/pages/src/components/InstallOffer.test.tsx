/** @vitest-environment jsdom */
import { deferred } from "@opensesame/app-core/lib/__tests__/deferred.js";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InstallOutcome, InstallState } from "../lib/install.js";
import { installViewSeams } from "../lib/use-install.js";
import { InstallPanel } from "../sections/settings/InstallPanel.js";
import { InstallOffer, installOfferDependencies } from "./InstallOffer.js";

const install = vi.fn<() => Promise<InstallOutcome>>();
const originalView = { ...installViewSeams };
const originalDeps = { ...installOfferDependencies };

function show(
  state: InstallState,
  persisted: boolean | null = false,
  view = <InstallOffer />,
) {
  Object.assign(installViewSeams, { state, persisted, install });
  return render(view);
}

const actionName = { name: "Install OpenSesame" };
const installButton = () => screen.getByRole("button", actionName);
function pressInstall() {
  show("prompt");
  fireEvent.click(installButton());
}

beforeEach(() => {
  install.mockReset().mockResolvedValue("accepted");
  // Keep the real store’s persistence flag independent of these render tests.
  Object.assign(installOfferDependencies, originalDeps, {
    ensurePersistence: () => Promise.resolve(false),
  });
});

afterEach(() => {
  cleanup();
  Object.assign(installViewSeams, originalView);
  Object.assign(installOfferDependencies, originalDeps);
});

describe("the install offer", () => {
  it("renders nothing at all where the browser cannot install", () => {
    // ADRs 0077 and 0086 §2 withhold the entire card here.
    const { container } = show("unavailable");
    expect(container.firstChild).toBeNull();
  });

  it("offers the install as an action inside the card that justifies it", () => {
    show("prompt");
    expect(screen.getByText("This browser can install it")).toBeDefined();
    const action = installButton();
    // The card uses an icon key. The screen reserves .go for its final action.
    expect(action.className).toContain("icon-btn");
    expect(action.closest(".found")).not.toBeNull();
    expect(document.querySelector(".go")).toBeNull();
  });

  it("names the deployment, not just the host that serves it", () => {
    // Two Pages deployments can share a host and differ only by base path.
    show("prompt");
    const base = import.meta.env.BASE_URL.replace(/\/$/, "");
    expect(screen.getByText(`${window.location.host}${base}`)).toBeDefined();
  });

  it("opens the browser dialog from the reader's own press", async () => {
    // The prompt requires transient user activation.
    pressInstall();
    await waitFor(() => expect(install).toHaveBeenCalledOnce());
  });

  // InstallOffer.store.test.tsx covers the consumed browser event.
  it("says it is waiting while the browser has the dialog open", async () => {
    const dialog = deferred<InstallOutcome>();
    install.mockReturnValue(dialog.promise);
    pressInstall();
    const waiting = await screen.findByRole("button", {
      name: "Waiting for the browser…",
    });
    expect(waiting.getAttribute("aria-busy")).toBe("true");
    dialog.resolve("dismissed");
    await waitFor(() => expect(installButton()).toBeDefined());
  });

  it("gives iOS the three taps, in the words the OS uses", () => {
    show("manual");
    expect(
      screen.getByText("Add to Home Screen", { selector: "strong" }),
    ).toBeDefined();
    expect(document.querySelectorAll(".keep__step")).toHaveLength(3);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("keeps the steps a list for the one engine that renders them", () => {
    // Safari can drop list semantics when CSS removes list markers.
    show("manual");
    expect(screen.getByRole("list")).toBeDefined();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
  });

  it("does not make the glyphs repeat the words beside them", () => {
    // A named glyph would make screen readers announce “Share” twice.
    show("manual");
    for (const svg of document.querySelectorAll(".keep__glyph svg")) {
      expect(svg.getAttribute("aria-hidden")).toBe("true");
    }
  });

  it("does not tell an iOS in-app browser to look in Safari", () => {
    show("manual");
    expect(document.body.textContent).not.toContain("Safari");
  });

  it("reports an install rather than offering one again", () => {
    show("installed");
    expect(screen.getByText("Installed")).toBeDefined();
    expect(document.querySelector(".found--done")).not.toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says so when the device agreed to keep the storage", () => {
    show("installed", true);
    expect(
      screen.getByText("kept — this device agreed to hold it"),
    ).toBeDefined();
  });

  it("does not claim persistence the browser never granted", () => {
    show("installed", false);
    expect(screen.getByText("on this device")).toBeDefined();
    expect(screen.queryByText(/agreed to hold it/)).toBeNull();
  });

  it("withholds the heading with the body, so no host can strand one", () => {
    const { container } = show(
      "unavailable",
      false,
      <InstallOffer heading="Keep it on this device" />,
    );
    expect(container.firstChild).toBeNull();
    expect(screen.queryByText("Keep it on this device")).toBeNull();
  });

  it("says nothing when the browser refused to trace the gesture", async () => {
    // A retry leaves the event live. Sending the user to a menu would be wrong.
    install.mockResolvedValue("retry");
    pressInstall();
    // Check silence only after the live button returns.
    const key = await screen.findByRole("button", actionName);
    expect(key.getAttribute("aria-busy")).toBe("false");
    expect(install).toHaveBeenCalledOnce();
    expect(document.body.textContent).not.toContain("browser's own menu");
  });

  it.each([
    [
      "says something even when the install call itself throws",
      new Error("boom"),
      /could not open the install dialog/,
    ],
    [
      "speaks the outcome, which replaces the card that had focus",
      "dismissed",
      /Not installed/,
    ],
  ] as const)("%s", async (_, outcome, message) => {
    if (outcome instanceof Error) install.mockRejectedValue(outcome);
    else install.mockResolvedValue(outcome);
    pressInstall();
    await waitFor(() => expect(screen.getByText(message)).toBeDefined());
  });

  it("stays on screen after a refusal, and says where the road is now", () => {
    show("dismissed");
    expect(screen.getByText("Install from the browser menu")).toBeDefined();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("never claims an outcome it could not read", () => {
    // The browser may have installed successfully without returning an answer.
    show("dismissed");
    const text = document.body.textContent ?? "";
    expect(text).not.toContain("nothing was installed");
    expect(text).not.toContain("No harm done");
  });

  it("asks for persistent storage however the install happened", async () => {
    // An address-bar install or a later launch also enters this state.
    const ensure = vi.fn().mockResolvedValue(true);
    Object.assign(installOfferDependencies, { ensurePersistence: ensure });
    show("installed");
    await waitFor(() => expect(ensure).toHaveBeenCalledOnce());
  });

  it("states the reason installing matters to a vault, not a generic pitch", () => {
    show("prompt");
    expect(screen.getByText("its own window, offline")).toBeDefined();
  });
});

describe("Settings → General → Install", () => {
  // A null override keeps the real store’s persistence reading in Settings.
  const panel = (state: InstallState) => show(state, null, <InstallPanel />);

  it.each([
    ["leaves Chromium's one-gesture dialog to the wordmark", "prompt"],
    [
      "is absent where the browser can neither install nor report one",
      "unavailable",
    ],
  ] as const)("%s", (_, state) => {
    const { container } = panel(state);
    expect(container.firstChild).toBeNull();
    expect(screen.queryByRole("heading", { name: "Install" })).toBeNull();
  });

  it("still reports an install that has already happened", () => {
    panel("installed");
    expect(screen.getByText("Installed")).toBeDefined();
  });
});
