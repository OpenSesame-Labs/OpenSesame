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
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

function renderSwitcher() {
  return render(<ProjectSwitcher />, { wrapper: MemoryRouter });
}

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
