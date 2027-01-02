import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  publish,
  resetWorkerController,
} from "@opensesame/app-core/lib/capabilities/worker/state.js";
import { reportClaim } from "@opensesame/app-core/lib/claims/route-model.js";
import { resetConnectivityMonitorForTests } from "@opensesame/app-core/lib/connectivity-monitor.js";
import {
  clearNotices,
  dismissNotice,
  listNotices,
  setStatusNotice,
} from "@opensesame/app-core/lib/notices.js";
/** @vitest-environment jsdom */
import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppRoot } from "../app-root.js";
import { NoticeCorner } from "./NoticeCorner.js";
import { notificationsBarSeams } from "./NotificationsBar.js";
import { ShellUpdateMark } from "./ShellUpdateMark.js";

const srcRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const readStyle = (file: string) => readFileSync(join(srcRoot, file), "utf8");

function rule(selector: string): string {
  const css = readStyle("styles.css");
  const start = css.indexOf(`\n${selector} {`);
  expect(start).toBeGreaterThan(-1);
  return css.slice(start, css.indexOf("}", start));
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  clearNotices();
});

function renderInRouter(content = <NoticeCorner />) {
  return render(<MemoryRouter>{content}</MemoryRouter>).container;
}

const active = (container: HTMLElement) =>
  container.querySelector(".notice-corner")?.hasAttribute("data-active");

const urgent = () =>
  screen.getByRole("alert", { name: "Urgent notifications" }).textContent;

function failure(body = "That did not work.") {
  act(() => {
    setStatusNotice({ id: "unlock:error", tone: "err", title: "Unlock", body });
  });
}

function renderFailureWithBell(content?: React.ReactElement) {
  vi.spyOn(notificationsBarSeams, "NotificationsBar").mockImplementation(() => (
    <button type="button" aria-label="Notifications" />
  ));
  const container = renderInRouter(content);
  failure();
  return container;
}

describe("NoticeCorner", () => {
  it("is a block in the document flow, never an overlay", () => {
    const block = rule(".notice-corner");
    expect(block).not.toMatch(/position\s*:/);
    expect(block).not.toMatch(/z-index\s*:/);
    expect(block).toMatch(/justify-content:\s*flex-end/);
  });

  it("sits before the screen body in AppRoot, so it cannot cover it", () => {
    const container = renderFailureWithBell(
      <AppRoot
        slots={{
          hasAuthResponse: () => true,
          FederationReturn: () => (
            <button type="button" className="signin__skip">
              Skip
            </button>
          ),
        }}
      />,
    );
    const corner = container.querySelector(".notice-corner");
    const skip = container.querySelector(".signin__skip");
    if (!corner || !skip) throw new Error("corner and skip must both render");
    expect(
      corner.compareDocumentPosition(skip) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("keeps empty named live regions without an active notice layout", () => {
    const { container } = render(<NoticeCorner />);
    expect(active(container)).toBe(false);
    expect(urgent()).toBe("");
    expect(
      screen.getByRole("status", { name: "Notifications" }).textContent,
    ).toBe("");
  });

  it("does not let empty live regions select the active unlock layout", () => {
    for (const file of [
      "screens/unlock.css",
      "tutorial/first-visit/first-visit-seat.css",
    ]) {
      const source = readStyle(file);
      expect(source).not.toContain(":has(.notice-corner)");
      expect(source).toContain(":has(.notice-corner[data-active])");
    }
  });

  it("appears with a bell when a failure is raised, and goes when it clears", () => {
    const container = renderFailureWithBell();
    expect(screen.getByRole("button", { name: "Notifications" })).toBeTruthy();
    act(() => clearNotices());
    expect(active(container)).toBe(false);
  });

  it("shows a fresh failure's card beside the bell, so a shellless screen never reads as a no-op", () => {
    renderInRouter();
    expect(urgent()).toBe("");
    failure("This authenticator did not return a WebAuthn PRF result.");
    // The card is on screen without the sheet being opened — the caret stays
    // where the ceremony left it.
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("alert").textContent).toMatch(
      /did not return a WebAuthn PRF result/,
    );
    failure("Still did not work.");
    expect(screen.getByRole("alert").textContent).toMatch(/Still did not work/);
  });

  it("keeps warn notices behind the bell", () => {
    renderInRouter();
    act(() => {
      setStatusNotice({
        id: "host-down",
        tone: "warn",
        title: "Service unavailable",
        body: "Authorization needs a connection.",
      });
    });
    expect(urgent()).toBe("");
    expect(screen.queryByText("Authorization needs a connection.")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Notifications — 1 pending" }),
    ).toBeTruthy();
  });
});

describe("ClaimDropAnnouncement", () => {
  it("shows the latest claim in an in-flow alert while retaining the earlier notice", () => {
    renderInRouter();
    act(() => {
      reportClaim("First.");
      reportClaim("Second.");
    });
    expect(urgent()).toContain("Second.");
    expect(urgent()).not.toContain("First.");
    expect(listNotices()).toHaveLength(2);
  });

  it("clears when the claim notice is dismissed from the tray", () => {
    renderInRouter();
    act(() => reportClaim("Refused."));
    expect(urgent()).toContain("Refused.");
    const id = listNotices().find((n) => n.body === "Refused.")?.id;
    expect(id).toBeTruthy();
    act(() => dismissNotice(id ?? ""));
    expect(urgent()).toBe("");
  });
});

describe("ShellUpdateMark", () => {
  beforeEach(({ onTestFinished }) => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    resetConnectivityMonitorForTests();
    onTestFinished(() => {
      resetWorkerController();
      resetConnectivityMonitorForTests();
    });
  });

  it("is absent while online and no release is waiting", () => {
    render(<ShellUpdateMark />);
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("names a waiting release", () => {
    publish({ updateReady: true });
    render(<ShellUpdateMark />);
    expect(
      screen.getByRole("img", {
        name: "Update ready — installs when you lock the vault",
      }),
    ).toBeTruthy();
  });
});
