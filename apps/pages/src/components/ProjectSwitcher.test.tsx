/** @vitest-environment jsdom */
import { guestAuthSeams } from "@opensesame/app-core/lib/guest-auth.js";
import { clearNotices } from "@opensesame/app-core/lib/notices.js";
import {
  type PagesProject,
  type ProjectsState,
  projectSeams,
} from "@opensesame/app-core/lib/projects.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { gestureLimits } from "../lib/gestures.js";
import { stubPointer } from "../lib/use-narrow.test-support.js";
import { ProjectSwitcher, projectSwitcherSeams } from "./ProjectSwitcher.js";
import { expectInTray } from "./tray.test-support.js";

function project(id: string, name: string, day: number): PagesProject {
  return {
    id,
    name,
    kind: id === "personal" ? "personal" : "standard",
    createdAt: `2025-01-0${day}T00:00:00Z`,
  };
}
const state: ProjectsState = { v: 1, projects: [], activeId: "personal" };
const create = vi.fn<typeof projectSeams.createProject>();
const activate = vi.fn<typeof projectSeams.setActiveProject>();
const changed = vi.fn<typeof projectSwitcherSeams.afterProjectChange>();

beforeEach(() => {
  state.activeId = "personal";
  state.projects = [
    project("personal", "Personal", 1),
    project("prj_work", "Work", 2),
  ];
  vi.spyOn(vaultStore, "isUnlocked").mockReturnValue(false);
  vi.spyOn(projectSeams, "projectsState").mockReturnValue(state);
  vi.spyOn(projectSeams, "subscribeProjects").mockReturnValue(() => {});
  vi.spyOn(projectSeams, "createProject").mockImplementation(
    create.mockReset(),
  );
  vi.spyOn(projectSeams, "setActiveProject").mockImplementation(
    activate.mockReset(),
  );
  vi.spyOn(projectSwitcherSeams, "afterProjectChange").mockImplementation(
    changed.mockReset().mockResolvedValue(undefined),
  );
  vi.spyOn(guestAuthSeams, "continueAsGuest").mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  clearNotices();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const title = "Vaults on this device";
const personal = () => screen.getByRole("button", { name: "personal" });
const click = fireEvent.click;
function renderSwitcher(accountLabel = "") {
  const prompt = <ProjectSwitcher accountLabel={accountLabel} />;
  return render(prompt, { wrapper: MemoryRouter });
}

function openMenu() {
  const toggle = document.querySelector(".project-switcher .prompt__seg");
  if (!toggle) throw new Error("switcher toggle not rendered");
  click(toggle);
}

function vaultRow(label: string): HTMLElement {
  const matches = [...document.querySelectorAll(".vault-row__body")].filter(
    (el) => el.querySelector(".vault-row__name")?.textContent === label,
  );
  const [row] = matches;
  if (matches.length !== 1 || !(row instanceof HTMLElement))
    throw new Error(`missing row ${label}`);
  return row;
}

function showMenu() {
  const view = renderSwitcher();
  openMenu();
  return view;
}
function backdrop(root: ParentNode = document) {
  const element = root.querySelector(".project-switcher__backdrop");
  if (!element) throw new Error("no backdrop");
  return element;
}

function submitName(value: string) {
  const submit = screen.getByRole("button", { name: "Create a new vault" });
  expect(submit).toHaveProperty("disabled", true);
  fireEvent.change(screen.getByLabelText("New vault name"), {
    target: { value },
  });
  expect(submit).toHaveProperty("disabled", false);
  click(submit);
}
describe("ProjectSwitcher — the @tomb prompt", () => {
  it.each(["opener", "popup"] as const)(
    "Escape from the %s closes only the switcher and restores its opener",
    (source) => {
      const outerEscape = vi.fn();
      render(
        // biome-ignore lint/a11y/noStaticElementInteractions: observes bubbling to an ancestor, not an interactive control
        <div onKeyDown={outerEscape}>
          <MemoryRouter>
            <ProjectSwitcher />
          </MemoryRouter>
        </div>,
      );
      const opener = screen.getByTitle("Switch vault");
      opener.focus();
      click(opener);
      const popup = document.querySelector(".project-switcher__menu");
      const target =
        source === "opener" ? opener : popup?.querySelector("button");
      if (!target) throw new Error("switcher focus target missing");
      target.focus();
      fireEvent.keyDown(target, { key: "Escape" });
      expect(screen.queryByLabelText(title)).toBeNull();
      expect(document.activeElement).toBe(opener);
      expect(outerEscape).not.toHaveBeenCalled();
      fireEvent.keyDown(opener, { key: "Escape" });
      expect(outerEscape).toHaveBeenCalledTimes(1);
    },
  );

  it("names the open vault and stays closed until asked", () => {
    renderSwitcher();
    expect(screen.queryByText(title)).toBeNull();
    expect(personal()).toBeTruthy();
    openMenu();
    expect(screen.getByText(title)).toBeTruthy();
    // The cost of a switch is said where it is paid.
    expect(screen.getByText("switching locks this one")).toBeTruthy();
  });

  it("distinguishes a vault named after the active account", () => {
    renderSwitcher("Personal");
    expect(screen.getByRole("button", { name: "vault" })).toBeTruthy();
  });

  it("lists device vaults without an extra guest option", () => {
    showMenu();
    expect(vaultRow("personal")).toBeTruthy();
    expect(vaultRow("Work")).toBeTruthy();
    expect(screen.queryByText("guest")).toBeNull();
  });

  it("shows one row when personal is the only vault", () => {
    state.projects.pop();
    showMenu();
    expect(vaultRow("personal")).toBeTruthy();
    expect(document.querySelectorAll(".vault-row")).toHaveLength(1);
  });

  it("switching vaults delegates to the store without reloading", async () => {
    activate.mockResolvedValue(undefined);
    const reload = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload });
    showMenu();
    click(vaultRow("Work"));
    // The menu closes only once the swap has finished: wait for that, not
    // for its first call, or a busy runner reads the menu still open.
    await waitFor(() => expect(screen.queryByText(title)).toBeNull());
    expect(activate).toHaveBeenCalledWith("prj_work");
    // Nothing on this device shares a key, so the swap locks.
    expect(changed).toHaveBeenCalledWith(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it("surfaces swap failures instead of reloading", async () => {
    activate.mockRejectedValue(new Error("vault busy"));
    showMenu();
    click(vaultRow("Work"));
    await expectInTray("vault busy");
  });

  it("Escape and the backdrop both close the menu", () => {
    const { unmount } = showMenu();
    fireEvent.keyDown(screen.getByLabelText(title), { key: "Escape" });
    expect(screen.queryByText(title)).toBeNull();
    unmount();
    click(backdrop(showMenu().container));
    expect(screen.queryByText(title)).toBeNull();
  });

  it.each([
    ["seals a new vault from the draft name and activates it", false],
    [
      "carries an open vault's key into a new one instead of reauthenticating",
      true,
    ],
  ] as const)("%s", async (_, unlocked) => {
    vi.mocked(vaultStore.isUnlocked).mockReturnValue(unlocked);
    create.mockResolvedValue(project("prj_side", "Side quest", 3));
    activate.mockResolvedValue(undefined);
    showMenu();
    submitName("Side quest");
    await waitFor(() => expect(changed).toHaveBeenCalledWith(unlocked));
    expect(create).toHaveBeenCalledWith("Side quest");
    expect(activate).toHaveBeenCalledWith("prj_side");
  });

  it("reports create failures inline", async () => {
    create.mockRejectedValue(new Error("name taken"));
    showMenu();
    submitName("Personal");
    await expectInTray("name taken");
  });

  it("never deletes from the prompt — that lives in Settings → Vaults", () => {
    showMenu();
    expect(screen.queryByRole("button", { name: /Delete/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Manage" })).toBeTruthy();
  });

  it.each([
    ["falls back to the first vault when the active id is unknown", false],
    [
      "falls back to the personal label when there are no projects at all",
      true,
    ],
  ] as const)("%s", (_, empty) => {
    if (empty) state.projects = [];
    state.activeId = "ghost";
    renderSwitcher();
    expect(personal()).toBeTruthy();
  });
  it("clicking the toggle again closes the menu", () => {
    showMenu();
    expect(screen.getByText(title)).toBeTruthy();
    openMenu();
    expect(screen.queryByText(title)).toBeNull();
  });

  it("stringifies non-Error failures from swap and create", async () => {
    activate.mockRejectedValue("plain string failure");
    showMenu();
    click(vaultRow("Work"));
    await expectInTray("plain string failure");

    create.mockRejectedValue("create blew up");
    submitName("X");
    await expectInTray("create blew up");
  });
});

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
  stubPointer(touch);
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
  const menu = container.querySelector(".project-switcher__menu");
  return { asked, session, menu };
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
    state.activeId = "prj_work";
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
    const workRow = vaultRow("Work").closest(".vault-row");
    if (!workRow) throw new Error("no Work row");
    expect(face(workRow)).toBe(atPrompt);
  });

  it("a finger held on it opens the list of vaults by name, and the lift does not close it", () => {
    const toggle = hold();
    expect(screen.getByLabelText(title)).toBeTruthy();
    expect(vaultRow("Work")).toBeTruthy();
    click(toggle);
    expect(screen.getByLabelText(title)).toBeTruthy();
    click(toggle);
    expect(screen.queryByLabelText(title)).toBeNull();
  });

  it("keeps the list open when the browser aims the lift's click at the backdrop that appeared under the finger", () => {
    hold();
    const overlay = backdrop();
    click(overlay);
    expect(screen.getByLabelText(title)).toBeTruthy();
    // A later press on the backdrop is a real dismissal.
    act(() => pointerDown(overlay));
    click(overlay);
    expect(screen.queryByLabelText(title)).toBeNull();
  });

  it("lets a held finger pick another vault from the list", async () => {
    hold();
    vi.useRealTimers();
    click(vaultRow("Work"));
    await waitFor(() => expect(activate).toHaveBeenCalledWith("prj_work"));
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
    const first = toggle.firstElementChild;
    expect(first?.getAttribute("class")).toContain("prompt__glyph");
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
    click(toggle);
    expect(screen.getByLabelText(title)).toBeTruthy();
  });
});
