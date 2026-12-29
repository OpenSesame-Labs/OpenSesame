import { overlapCast } from "@opensesame/os-domain";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { gestureLimits } from "../lib/gestures.js";
import { matchMediaFor } from "../lib/use-narrow.test-fake.js";

const proj = vi.hoisted(() => ({
  state: {
    v: 1,
    projects: [
      {
        id: "personal",
        name: "Personal",
        kind: "personal" as const,
        createdAt: "2025-01-01T00:00:00Z",
      },
      {
        id: "prj_work",
        name: "Work",
        kind: "standard" as const,
        createdAt: "2025-01-02T00:00:00Z",
      },
    ],
    activeId: "personal",
  },
  createProject: vi.fn(),
  setActiveProject: vi.fn(),
  afterProjectChange: vi.fn(),
  continueAsGuest: vi.fn(),
  unlocked: false,
}));

import { projectSeams } from "@opensesame/app-core/lib/projects.js";

Object.assign(projectSeams, {
  projectsState: () => proj.state,
  subscribeProjects: () => () => {},
  createProject: proj.createProject,
  setActiveProject: proj.setActiveProject,
});

import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";

vi.spyOn(vaultStore, "isUnlocked").mockImplementation(() => proj.unlocked);

import { guestAuthSeams } from "@opensesame/app-core/lib/guest-auth.js";

Object.assign(guestAuthSeams, { continueAsGuest: proj.continueAsGuest });

import { ProjectSwitcher, projectSwitcherSeams } from "./ProjectSwitcher.js";

Object.assign(projectSwitcherSeams, {
  afterProjectChange: proj.afterProjectChange,
});

function renderSwitcher() {
  return render(
    <MemoryRouter>
      <ProjectSwitcher />
    </MemoryRouter>,
  );
}

const click = fireEvent.click;
function openMenu() {
  const toggle = document.querySelector(".project-switcher .prompt__seg");
  if (!toggle) throw new Error("switcher toggle not rendered");
  click(toggle);
}

/** A vault row inside the open menu, by its label. */
function vaultRow(label: string): HTMLElement {
  const matches = [...document.querySelectorAll(".vault-row__body")].filter(
    (el) => el.querySelector(".vault-row__name")?.textContent === label,
  );
  if (matches.length !== 1) throw new Error(`vault row ${label} not found`);
  return overlapCast(matches[0]);
}

const title = "Vaults on this device";
const personal = () => screen.getByRole("button", { name: "personal" });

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
  renderSwitcher();
  const toggle = personal();
  act(() => {
    pointerDown(toggle);
    vi.advanceTimersByTime(gestureLimits.longPressMs + 10);
  });
  return toggle;
}

function contextMenu(touch: boolean) {
  vi.stubGlobal("matchMedia", matchMediaFor(touch));
  const session = vi.fn();
  const { container } = render(
    <MemoryRouter>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: observe context events that reach the parent */}
      <div onContextMenu={session}>
        <ProjectSwitcher />
      </div>
    </MemoryRouter>,
  );
  const asked = fireEvent.contextMenu(personal());
  return {
    asked,
    session,
    menu: container.querySelector(".project-switcher__menu"),
  };
}
function expectSessionMenu(touch: boolean) {
  const { menu, session } = contextMenu(touch);
  expect(session).toHaveBeenCalledTimes(1);
  expect(menu).toBeNull();
}

/** The phone's top bar draws the glyph alone: `glyph.css` hides the name. */
function hideNames(): () => void {
  const style = document.createElement("style");
  style.textContent = ".prompt__name { display: none; }";
  document.head.append(style);
  return () => style.remove();
}

beforeEach(() => {
  proj.state.activeId = "personal";
  proj.unlocked = false;
  proj.setActiveProject.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
describe("ProjectSwitcher — the glyph a phone draws for the name", () => {
  beforeEach(hideNames);
  it("keeps the name for assistive tech and draws the dots beside it", () => {
    renderSwitcher();
    const toggle = personal();
    expect(toggle.querySelector(".prompt__name")?.textContent).toBe("personal");
    expect(toggle.querySelector("svg.prompt__glyph")).not.toBeNull();
    expect(toggle.getAttribute("title")).toBe("Switch vault");
  });

  it("gives each vault its own face, and the same face in the menu as at the prompt", () => {
    proj.state.activeId = "prj_work";
    renderSwitcher();
    const face = (root: ParentNode) =>
      root.querySelector(".glyph__on")?.getAttribute("d");
    const atPrompt = face(
      screen.getByRole("button", { name: /work/i, expanded: false }),
    );
    openMenu();
    const rows = [...document.querySelectorAll(".vault-row")];
    const faces = rows.map(face);
    expect(new Set(faces).size).toBe(rows.length);
    const workRow = rows.find(
      (row) => row.querySelector(".vault-row__name")?.textContent === "Work",
    );
    if (!workRow) throw new Error("no Work row");
    expect(face(workRow)).toBe(atPrompt);
  });

  it("a finger held on it opens the list of vaults by name, and the lift does not close it", () => {
    const toggle = hold();
    expect(screen.getByLabelText(title)).toBeTruthy();
    expect(vaultRow("Work")).toBeTruthy();
    click(toggle);
    expect(screen.getByLabelText(title)).toBeTruthy();
    // The next press is an ordinary one again.
    click(toggle);
    expect(screen.queryByLabelText(title)).toBeNull();
  });

  it("keeps the list open when the browser aims the lift's click at the backdrop that appeared under the finger", () => {
    hold();
    const backdrop = document.querySelector(".project-switcher__backdrop");
    if (!backdrop) throw new Error("no backdrop");
    click(backdrop);
    expect(screen.getByLabelText(title)).toBeTruthy();
    // A later press on the backdrop is a real dismissal.
    act(() => {
      pointerDown(backdrop);
    });
    click(backdrop);
    expect(screen.queryByLabelText(title)).toBeNull();
  });

  it("lets a held finger pick another vault from the list", async () => {
    hold();
    vi.useRealTimers();
    click(vaultRow("Work"));
    await waitFor(() =>
      expect(proj.setActiveProject).toHaveBeenCalledWith("prj_work"),
    );
  });

  it("answers a touch long-press's own contextmenu with the list, not the session menu", () => {
    const { asked, session, menu } = contextMenu(true);
    expect(asked).toBe(false);
    expect(session).not.toHaveBeenCalled();
    expect(menu).not.toBeNull();
  });

  it("leaves a mouse's right-click to the session menu", () => {
    expectSessionMenu(false);
  });
});

describe("ProjectSwitcher — where the name is drawn beside its glyph, nothing changes", () => {
  it("draws the glyph and the name together, the mark first", () => {
    renderSwitcher();
    const toggle = personal();
    const children = [...toggle.children].map((el) => el.getAttribute("class"));
    expect(children[0]).toContain("prompt__glyph");
    expect(toggle.querySelector("svg.prompt__glyph")).not.toBeNull();
    const name = toggle.querySelector(".prompt__name");
    if (!name) throw new Error("no name");
    expect(getComputedStyle(name).display).not.toBe("none");
  });

  it("leaves a touch long-press's contextmenu to the session menu, as before", () => {
    expectSessionMenu(true);
  });

  it("does not take a held finger for the switcher either", () => {
    const toggle = hold();
    expect(screen.queryByLabelText(title)).toBeNull();
    // …and the lift is an ordinary tap that opens it, as it always did.
    click(toggle);
    expect(screen.getByLabelText(title)).toBeTruthy();
  });
});
