/** @vitest-environment jsdom */

/**
 * Tutorials lists replayable walkthroughs. Ask offers only walkthroughs
 * that can run on the current screen and device.
 */

import {
  TUTORIAL_AREAS,
  type TutorialGroup,
  tutorialLibrary,
} from "@opensesame/app-core/tutorial/registry/areas.js";
import {
  type GuideGoalDescriptor,
  guideGoal,
} from "@opensesame/app-core/tutorial/registry/goals.js";
import { fakeAgentAlwaysUnavailable } from "@opensesame/support-agent";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import {
  TOURING,
  disposeSupport,
  showQuestions as openQuestions,
  openSupport,
  openWrittenHelp,
  tutorialCard,
} from "../__tests__/a11y/harness.js";
import { filterLibrary } from "./SupportTutorials.js";
import {
  mount,
  openPanel as openSupportPanel,
  resetSupport,
  showQuestions,
  waitForPanelToClose,
} from "./support-test-harness.js";

function only<T extends HTMLElement>(node: T | null | undefined): T {
  if (!node) throw new Error("the element the test needs is not on the page");
  return node;
}

afterEach(disposeSupport);

function openForRoute(route: string) {
  return openSupport(fakeAgentAlwaysUnavailable("no_local_model"), {
    transport: "none",
    route,
    targets: ["shell.lock"],
  });
}

const tutorialRow = (root: HTMLElement, id: string) =>
  root.querySelector<HTMLElement>(`[data-tutorial="${id}"]`);

const searchField = (sheet: HTMLElement) =>
  within(sheet).getByLabelText("Search the written help");
const exitButton = (card: HTMLElement) =>
  within(card).getByRole("button", { name: "Exit tutorial" });

async function openLibrary(route = "/vault") {
  const { user, sheet } = await openForRoute(route);
  await user.click(within(sheet).getByRole("tab", { name: "Tutorials" }));
  const library = await within(sheet).findByRole("region", {
    name: "Tutorials",
  });
  return { user, sheet, library };
}

describe("the Tutorials tab", () => {
  it("opens on Tutorials — the tour is the primary road — and the tabs are a named, selectable pair", async () => {
    const { sheet, user } = await openWrittenHelp();
    const tabs = within(sheet).getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Search", "Tutorials"]);
    expect(tabs[0]?.getAttribute("aria-selected")).toBe("false");
    expect(tabs[1]?.getAttribute("aria-selected")).toBe("true");
    // Password basics leads the library a first run opens on.
    expect(
      within(sheet).getByRole("heading", { name: "Password basics", level: 3 }),
    ).toBeTruthy();
    await user.click(only(tabs[0]));
    expect(tabs[0]?.getAttribute("aria-selected")).toBe("true");
  });

  it("can enable, pause and turn off tips without leaving the library", async () => {
    const { user, library } = await openLibrary();
    const controls = within(library);
    const mode = controls.getByRole<HTMLSelectElement>("combobox", {
      name: "Tips on new screens",
    });
    expect(mode.value).toBe("default");
    // Tips already speak in the default, so the pause is there from the start.
    const pause = { name: "Pause tips until reload" };
    expect(controls.getByRole("switch", pause)).toBeTruthy();
    await user.selectOptions(mode, "offer");
    await user.click(controls.getByRole("switch", pause));
    expect(
      controls.getByRole("switch", { ...pause, checked: true }),
    ).toBeTruthy();
    await user.selectOptions(mode, "off");
    expect(controls.queryByRole("switch", pause)).toBeNull();
    expect(tutorialRow(library, "vault.lock")).toBeTruthy();
  });

  it("lists every tutorial that can start here, grouped, with its length", async () => {
    const { library } = await openLibrary();
    const groups = within(library)
      .getAllByRole("heading", { level: 3 })
      .filter((heading) => !heading.closest("details:not([open])"))
      .map((heading) => heading.textContent);
    expect(groups[0]).toBe("Password basics");
    expect(groups).toHaveLength(1);
    const more = within(library).getByText("More tutorials");
    expect(more.closest("details")?.open).toBe(false);
    await userEvent.click(more);
    for (const name of ["Your vault", "Keys and unlocking"])
      expect(within(library).getByRole("heading", { name })).toBeTruthy();

    const lock = tutorialRow(library, "vault.lock");
    expect(lock?.textContent).toContain("Lock the vault");
    expect(lock?.textContent).toContain("2 steps");
    // Every core goal that navigates is offered; each row is a button.
    const offered = [
      ...library.querySelectorAll<HTMLElement>("[data-tutorial]"),
    ].map((row) => row.dataset.tutorial);
    expect(offered.length).toBeGreaterThanOrEqual(20);
    expect(new Set(offered).size).toBe(offered.length);
  });

  it("finds optional tutorials without opening the disclosure", async () => {
    const { user, sheet, library } = await openLibrary();
    await user.type(searchField(sheet), "Keys and unlocking{Enter}");
    expect(within(library).queryByText("More tutorials")).toBeNull();
    expect(document.activeElement).toBe(
      library.querySelector("[data-tutorial]"),
    );
  });

  it("moves focus from search to the first result without starting it", async () => {
    const { user, library, sheet } = await openLibrary();
    const search = searchField(sheet);
    await user.type(search, "no-such-tutorial{Enter}");
    expect(document.activeElement).toBe(search);
    expect(within(library).getByText("No matching tutorials.")).toBeTruthy();
    await user.clear(search);
    await user.type(search, "Lock the vault{Enter}");
    expect(document.activeElement).toBe(tutorialRow(library, "vault.lock"));
    expect(sheet.isConnected).toBe(true);
  });

  it("offers no tutorial for a gate, which has no Support sheet to start one", async () => {
    const { library } = await openLibrary("/vault");
    for (const id of ["unlock.open", "setup.first-run", "broker.authorize"]) {
      expect(tutorialRow(library, id)).toBeNull();
    }
  });

  it("leaves out a tutorial this device has no use for", async () => {
    const { library } = await openLibrary("/vault");
    // No account is signed in, and no install is offered: both tours would
    // point at a control that is not drawn.
    expect(tutorialRow(library, "identity.sign-out")).toBeNull();
    expect(tutorialRow(library, "app.install")).toBeNull();
    expect(tutorialRow(library, "vault.lock")).not.toBeNull();
  });

  it("starts a tutorial from its row, and a second time replays it", async () => {
    const { user, sheet, library } = await openLibrary();
    await user.click(only(tutorialRow(library, "vault.lock")));
    const card = await tutorialCard();
    expect(card.textContent).toContain("Step 1 of 2");
    // The sheet stepped aside for it.
    await waitFor(() => expect(sheet.isConnected).toBe(false));

    await user.click(exitButton(card));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: /^Tutorial:/ })).toBeNull(),
    );

    await user.click(await screen.findByRole("button", { name: "Support" }));
    const again = await screen.findByRole("dialog", { name: "Support" });
    await user.click(within(again).getByRole("tab", { name: "Tutorials" }));
    await user.click(only(tutorialRow(again, "vault.lock")));
    expect((await tutorialCard()).textContent).toContain("Step 1 of 2");
  });
});

describe("filtering the library", () => {
  const ids = (group: TutorialGroup) =>
    group.tutorials.map((entry) => entry.goal.id);
  const goal = (id: string, title: string): GuideGoalDescriptor => ({
    id,
    title,
    routes: [],
    guide: "",
  });
  const groups = [
    {
      id: "vault",
      title: "Your vault",
      tutorials: [
        { goal: goal("a.b", "Lock the vault"), steps: 2 },
        { goal: goal("c.d", "Export the vault"), steps: 1 },
      ],
    },
    {
      id: "access",
      title: "Access",
      tutorials: [{ goal: goal("e.f", "Grant an agent access"), steps: 3 }],
    },
  ];

  it("keeps everything for a blank query", () => {
    expect(filterLibrary(groups, "  ")).toBe(groups);
  });

  it("narrows by title, and by the group a tutorial sits in", () => {
    for (const [query, id] of [
      ["export", "c.d"],
      ["access", "e.f"],
    ] as const)
      expect(filterLibrary(groups, query).flatMap(ids)).toEqual([id]);
    expect(filterLibrary(groups, "zebra")).toEqual([]);
  });

  it("only ever lists goals the product has, each placed in an area", () => {
    const placed = new Set(TUTORIAL_AREAS.flatMap((area) => area.goals));
    const rows = tutorialLibrary("/vault").flatMap(ids);
    expect(rows.length).toBeGreaterThan(0);
    for (const id of rows) {
      expect(guideGoal(id)?.id).toBe(id);
      expect(placed.has(id)).toBe(true);
    }
  });
});

describe("a walkthrough offered beside an answer", () => {
  afterEach(resetSupport);

  it("launches a named walkthrough with no model at all", async () => {
    const user = userEvent.setup();
    const { engine: built } = mount(
      fakeAgentAlwaysUnavailable("no_local_model"),
      "none",
    );
    await openSupportPanel(user);
    await showQuestions(user);
    expect(
      (await screen.findByRole("region", { name: "Questions" })).textContent,
    ).toContain("Where do I lock the vault?");
    await user.click(
      only(screen.getAllByRole("button", { name: "Show me" })[0]),
    );

    // The sheet steps aside; the tutorial opens on a sentence, then lights the lock.
    const card = await screen.findByRole("dialog", { name: /^Tutorial:/ });
    await waitForPanelToClose();
    await user.click(within(card).getByRole("button", { name: /^Next/ }));
    await waitFor(() =>
      expect(
        built.renderer.calls.some(
          (call) => call.kind === "focus" && call.target === "shell.lock",
        ),
      ).toBe(true),
    );
    // The mark says one is live; the exit key stops it.
    await screen.findByRole("button", { name: TOURING });
    await user.click(exitButton(card));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: TOURING })).toBeNull(),
    );
  });
});

async function askTitles(route: string) {
  const { user, sheet } = await openForRoute(route);
  await openQuestions(user);
  const questions = await within(sheet).findByRole("region", {
    name: "Questions",
  });
  return within(questions)
    .getAllByRole("button")
    .map((button) => button.textContent ?? "");
}

describe("the Ask tab", () => {
  it.each([
    [
      "lists no tour that only the library offers",
      ["Turn on Identity", "Turn on the Wallet"],
    ],
    [
      "hides what this device cannot use",
      [
        "Sign out of this device",
        "Sign in as somebody else",
        "Install this app on the device",
        "Add a passkey or authenticator app to your account",
      ],
    ],
  ] as const)("%s", async (_title, excluded) => {
    const titles = await askTitles("/settings");
    for (const title of excluded) expect(titles).not.toContain(title);
  });

  it("still lists what fits the screen", async () => {
    const titles = await askTitles("/vault");
    expect(titles.some((title) => /lock the vault/i.test(title))).toBe(true);
  });
});

describe("written help with no walkthrough", () => {
  it("is answered, and offers no Show me", async () => {
    const { user, sheet } = await openWrittenHelp();
    await openQuestions(user);
    const search = searchField(sheet);
    await user.type(search, "unlock the vault");
    const row = await within(sheet).findByRole("button", {
      name: "How do I unlock the vault?",
    });
    const topic = row.closest("article");
    expect(topic).not.toBeNull();
    if (topic) {
      expect(
        within(topic).queryByRole("button", { name: "Show me" }),
      ).toBeNull();
    }
  });
});
