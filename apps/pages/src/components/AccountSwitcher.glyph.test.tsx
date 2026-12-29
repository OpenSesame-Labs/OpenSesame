/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { identityHookSeams } from "../bindings/identity.js";
import { gestureLimits } from "../lib/gestures.js";
import { stubPointer } from "../lib/use-narrow.test-support.js";

const orgs = vi.hoisted(() => ({
  listOrgMemberships: vi.fn(),
}));

import { orgSeams } from "@opensesame/app-core/lib/orgs.js";

Object.assign(orgSeams, { listOrgMemberships: orgs.listOrgMemberships });

import { identitySeams } from "@opensesame/app-core/lib/identity.js";

Object.assign(identitySeams, {
  currentSession: () => null,
  identityBase: () => "http://127.0.0.1:18788",
});
Object.assign(identityHookSeams, { useIdentitySession: () => null });

import {
  GUEST_PROFILE_ID,
  setActiveOrgProfileId,
} from "@opensesame/app-core/lib/orgs.js";
import { AccountSwitcher } from "./AccountSwitcher.js";
import {
  closeContextMenu,
  contextMenuSnapshot,
} from "./context-menu/menu-model.js";

function renderSwitcher() {
  render(<AccountSwitcher />, { wrapper: MemoryRouter });
  return toggle();
}

function toggle(): HTMLElement {
  const element = document.querySelector<HTMLElement>(
    ".account-switcher .prompt__seg",
  );
  if (!element) throw new Error("account switcher toggle not rendered");
  return element;
}

function pointerDown(target: Element) {
  const event = new MouseEvent("pointerdown", {
    bubbles: true,
    clientX: 4,
    clientY: 4,
  });
  Object.defineProperty(event, "pointerType", { value: "touch" });
  target.dispatchEvent(event);
}

function hold() {
  vi.useFakeTimers();
  const seg = renderSwitcher();
  act(() => {
    pointerDown(seg);
    vi.advanceTimersByTime(gestureLimits.longPressMs + 10);
  });
  return seg;
}

function contextMenu(touch: boolean) {
  stubPointer(touch);
  const session = vi.fn();
  render(
    // biome-ignore lint/a11y/noStaticElementInteractions: observes bubbling to an ancestor, not an interactive control
    <div onContextMenu={session}>
      <AccountSwitcher />
    </div>,
    { wrapper: MemoryRouter },
  );
  const result = fireEvent.contextMenu(toggle());
  expect(session).not.toHaveBeenCalled();
  return result;
}

function expectAccountMenu(touch: boolean) {
  contextMenu(touch);
  const menu = contextMenuSnapshot();
  expect(menu?.label).toBe("Account");
  expect(menu?.groups.flat().map(({ label }) => label)).toEqual([
    "User Settings",
    "Explain",
  ]);
  expect(screen.queryByText("Accounts")).toBeNull();
}

/** The phone's top bar draws the glyph alone: `glyph.css` hides the name. */
function hideNames(): () => void {
  const style = document.createElement("style");
  style.textContent = ".prompt__name { display: none; }";
  document.head.append(style);
  return () => style.remove();
}

beforeEach(() => {
  sessionStorage.clear();
  setActiveOrgProfileId(GUEST_PROFILE_ID);
  orgs.listOrgMemberships.mockReset().mockResolvedValue([]);
  identityHookSeams.useIdentitySession = () => null;
  identitySeams.currentSession = () => null;
});

afterEach(() => {
  cleanup();
  closeContextMenu();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("AccountSwitcher — the glyph a phone draws for the name", () => {
  beforeEach(hideNames);

  it("opens User Settings by tapping the phone's account menu, without a context menu", () => {
    stubPointer(true);
    function Where() {
      return <output aria-label="where">{useLocation().pathname}</output>;
    }
    render(
      <MemoryRouter initialEntries={["/vault"]}>
        <AccountSwitcher />
        <Where />
      </MemoryRouter>,
    );
    fireEvent.click(toggle());
    fireEvent.click(screen.getByRole("button", { name: "User Settings" }));
    expect(screen.getByLabelText("where").textContent).toBe("/settings/user");
    expect(screen.queryByText("Accounts")).toBeNull();
    expect(contextMenuSnapshot()).toBeNull();
  });

  it("names the control for assistive tech and draws the person's dots beside the name", () => {
    const seg = renderSwitcher();
    expect(seg.getAttribute("aria-label")).toBe(
      seg.querySelector(".prompt__name")?.textContent,
    );
    expect(seg.querySelector("svg.prompt__glyph")).not.toBeNull();
    expect(seg.getAttribute("title")).toBe("Switch account");
  });

  it("wears the organization's face while one is active, and the person's otherwise", async () => {
    const memberships = [
      {
        id: "org_acme",
        slug: "acme",
        displayName: "Acme",
        role: "member",
        state: "active",
      },
    ];
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    orgs.listOrgMemberships
      .mockResolvedValue(memberships)
      .mockReturnValueOnce(pending.then(() => memberships));
    const session = {
      principalId: "prn_8f3c",
      accessToken: "tok",
      issuerOrigin: "http://127.0.0.1:18788",
    };
    identityHookSeams.useIdentitySession = () => session;
    renderSwitcher();
    const face = () => toggle().querySelector(".glyph__on")?.getAttribute("d");
    const person = face();
    act(() => setActiveOrgProfileId("org_acme"));
    // A reply for a closed menu must not change the prompt's face.
    fireEvent.click(toggle());
    expect(orgs.listOrgMemberships).toHaveBeenCalledTimes(1);
    fireEvent.click(toggle());
    await act(async () => {
      release();
      await pending;
    });
    expect(face()).toBe(person);
    fireEvent.click(toggle());
    const row = await waitFor(() => {
      const item = [
        ...document.querySelectorAll(".account-switcher__item"),
      ].find((el) => el.textContent === "Acme");
      expect(item).toBeDefined();
      return item;
    });
    expect(face()).not.toBe(person);
    expect(row?.querySelector(".glyph__on")?.getAttribute("d")).toBe(face());
  });

  it("a finger held on it opens the profiles by name, and the lift does not close them", () => {
    const seg = hold();
    expect(screen.getByText("Accounts")).toBeTruthy();
    fireEvent.click(seg);
    expect(screen.getByText("Accounts")).toBeTruthy();
    fireEvent.click(seg);
    expect(screen.queryByText("Accounts")).toBeNull();
  });

  it("keeps the profiles open when the browser aims the lift's click at the backdrop that appeared under the finger", () => {
    hold();
    const backdrop = document.querySelector(".account-switcher__backdrop");
    if (!backdrop) throw new Error("no backdrop");
    fireEvent.click(backdrop);
    expect(screen.getByText("Accounts")).toBeTruthy();
    act(() => pointerDown(backdrop));
    fireEvent.click(backdrop);
    expect(screen.queryByText("Accounts")).toBeNull();
  });

  it("answers a touch long-press's own contextmenu with the profiles, not the session menu", () => {
    expect(contextMenu(true)).toBe(false);
    expect(screen.getByText("Accounts")).toBeTruthy();
  });

  it("opens User Settings from a mouse right-click without bubbling to the session menu", () => {
    expectAccountMenu(false);
  });
});

describe("AccountSwitcher — where the name is drawn beside its glyph, nothing changes", () => {
  it("draws the glyph and the name together, the mark first", () => {
    const seg = renderSwitcher();
    expect(seg.children[0]?.getAttribute("class")).toContain("prompt__glyph");
    expect(seg.querySelector("svg.prompt__glyph")).not.toBeNull();
    const name = seg.querySelector(".prompt__name");
    if (!name) throw new Error("no name");
    expect(getComputedStyle(name).display).not.toBe("none");
  });

  it("opens User Settings from a touch contextmenu when the name is visible", () => {
    expectAccountMenu(true);
  });

  it("does not take a held finger for the switcher either", () => {
    const seg = hold();
    expect(screen.queryByText("Accounts")).toBeNull();
    fireEvent.click(seg);
    expect(screen.getByText("Accounts")).toBeTruthy();
  });
});
