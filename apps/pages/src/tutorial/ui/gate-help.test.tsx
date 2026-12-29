/** @vitest-environment jsdom */

/**
 * What the help key on the screens in front of the shell opens (ADR 0166): the
 * same Support sheet, offline, listing the tutorials written for the screen.
 */

import type { ShellWrapperContribution as Wrapper } from "@opensesame/app-core/lib/capabilities/runtime-contract.js";
import { registerTutorialRealm } from "@opensesame/app-core/tutorial/registry/optional-tutorials.test-support.js";
import type { GuideRuntimeSnapshot } from "@opensesame/guide-runtime";
import { fakeAgentAlwaysUnavailable } from "@opensesame/support-agent";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useEffect } from "react";
import { MemoryRouter } from "react-router";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GateHelpSeat, GateHost, useGateRoute } from "../gate-seat.js";
import { supportSessionSeams, useSupportRoute } from "../session.js";
import {
  SupportGate,
  firstVaultSealingState,
  supportGateSeams,
} from "./SupportGate.js";
import { buildEngine } from "./support-test-engine.js";

beforeAll(async () => {
  await import("./SupportPanel.js");
});

beforeEach(() => {
  const revoke = registerTutorialRealm();
  const original = { ...supportSessionSeams };
  const loadEngine = supportGateSeams.loadEngine;
  Object.assign(supportSessionSeams, {
    onLock: () => () => {},
    clearTargets: () => {},
  });
  supportGateSeams.loadEngine = () =>
    Promise.resolve(buildEngine(fakeAgentAlwaysUnavailable("no_local_model")));
  return () => {
    cleanup();
    revoke();
    Object.assign(supportSessionSeams, original);
    supportGateSeams.loadEngine = loadEngine;
  };
});

const support: Wrapper = {
  id: "support",
  order: 10,
  Wrapper: ({ children }) => <>{children}</>,
  Gate: SupportGate,
};

const door = "/unlock/door";
function Screen({ route, seat }: { route: string; seat: boolean }) {
  useSupportRoute(route);
  return (
    <div data-testid="screen">
      <header data-testid="chrome">{seat ? <GateHelpSeat /> : null}</header>
      <button type="button">a road</button>
    </div>
  );
}

function host(wrappers: readonly Wrapper[], children: ReactNode) {
  return (
    <MemoryRouter>
      <GateHost wrappers={wrappers}>{children}</GateHost>
    </MemoryRouter>
  );
}
function renderGate(
  wrappers: readonly Wrapper[] = [support],
  route = door,
  seat = true,
) {
  return render(host(wrappers, <Screen route={route} seat={seat} />));
}

const keyOptions = { name: "Support" };
const key = () => screen.getByRole("button", keyOptions);
describe("what the key opens", () => {
  async function open(route = door, tab?: string | RegExp) {
    const user = userEvent.setup();
    renderGate([support], route);
    await user.click(key());
    await screen.findByRole("tab", { name: "Tutorials" });
    const sheet = await screen.findByRole("dialog", {
      name: "Support",
      busy: false,
    });
    const ui = within(sheet);
    expect(ui.queryByText("About this project")).toBeNull();
    expect(sheet.querySelector(".support__project-links")).toBeNull();
    if (tab) await user.click(ui.getByRole("tab", { name: tab }));
    return { ui, sheet };
  }
  const form = "/unlock/form";
  const ask = /^(Ask|Search)$/;
  async function tutorials(route: string) {
    const { sheet } = await open(route, "Tutorials");
    return Array.from(sheet.querySelectorAll("[data-tutorial]"), (row) =>
      row.getAttribute("data-tutorial"),
    );
  }
  async function showMe(route: string) {
    const { ui } = await open(route, ask);
    const title = await ui.findByText("How do I unlock the vault?");
    const article = title.closest("article");
    if (!article) throw new Error("no written-help row around the title");
    return within(article).queryByRole("button", { name: "Show me" });
  }
  it("is the Support sheet, with the written help to search and no model to ask", async () => {
    const { ui } = await open();
    expect(await ui.findByLabelText("Search the written help")).toBeTruthy();
    expect(ui.queryByRole("button", { name: /download/i })).toBeNull();
  });
  it("lists the tutorials written for this gate and none of the shell's", async () => {
    expect(await tutorials(door)).toEqual([
      "gate.front-door",
      "gate.guest",
      "gate.features",
      "gate.join",
    ]);
  });
  it("lists the typed-key tutorials on the unlock form, and not the door's", async () => {
    const ids = await tutorials(form);
    expect(ids).toContain("gate.unlock");
    expect(ids).not.toContain("gate.front-door");
    expect(ids).not.toContain("gate.unlock.passkey");
  });
  it("asks the shell's questions nowhere: the Ask tab is the gate's own", async () => {
    const { ui } = await open(door, ask);
    const questions = await ui.findByRole("region", { name: "Questions" });
    const titles = within(questions)
      .getAllByRole("button")
      .map((button) => button.textContent);
    expect(titles).not.toContain("Where do I lock the vault?");
    expect(titles).toContain("Create your vault");
  });
  it("offers a Show me for written help only where its screen can start the tour", async () => {
    expect(await showMe(form)).not.toBeNull();
    cleanup();
    expect(await showMe(door)).toBeNull();
  });
});

describe("the first-vault sealing handoff", () => {
  const guide = (status: "waiting" | "done", target?: string) =>
    // SAFETY: this fixture supplies every field the sealing-state helper reads.
    ({
      status,
      goal: "gate.front-door",
      tour: target
        ? { target, message: "Seal the vault.", step: 1, count: 8 }
        : null,
    }) as GuideRuntimeSnapshot;

  const create = guide("waiting", "unlock.create");
  const earlier = guide("waiting", "unlock.local-only");
  // Each row gives the initial state, guide, unlock result and expected handoff.
  it.each([
    [
      "disarms when Exit finishes the guide before sealing",
      [true, guide("done", "unlock.create"), false],
      false,
    ],
    [
      "arms on the action target used by the last create-page step",
      [false, create, false],
      true,
    ],
    [
      "keeps the simultaneous successful-unlock handoff armed",
      [true, guide("done"), true],
      true,
    ],
    [
      "does not arm an unrelated unlock from an earlier guide step",
      [false, earlier, true],
      false,
    ],
    [
      "disarms when Back leaves the live create-page walk",
      [true, earlier, false],
      false,
    ],
  ] as const)("%s", (_, [armed, snapshot, unlocked], expected) => {
    expect(firstVaultSealingState(armed, snapshot, unlocked)).toBe(expected);
  });
});

describe("where the key sits", () => {
  const chrome = () => screen.getByTestId("chrome");
  it("draws one icon key in the seat the screen drew, named and titled", () => {
    renderGate();
    const button = key();
    expect(screen.getAllByRole("button", keyOptions)).toHaveLength(1);
    expect(within(chrome()).getByRole("button", keyOptions)).toBe(button);
    expect(button.closest(".gate-seat")).not.toBeNull();
    expect(button.getAttribute("title")).toBe("Support");
    expect(button.className).toContain("icon-btn");
    // An icon and no painted verb (docs/design/controls.md).
    expect(button.textContent).toBe("");
  });

  it("is not drawn, and does not float, where the screen drew no seat", () => {
    renderGate([support], door, false);
    expect(screen.queryByRole("button", keyOptions)).toBeNull();
  });

  it("is not drawn when no capability contributed a gate", () => {
    renderGate([]);
    expect(screen.queryByRole("button", keyOptions)).toBeNull();
    expect(chrome().querySelector(".gate-seat")).not.toBeNull();
    expect(screen.getByRole("button", { name: "a road" })).toBeTruthy();
  });

  it("never takes the focus", () => {
    renderGate();
    expect(document.activeElement).toBe(document.body);
  });

  it("is a key a Tab reaches", async () => {
    const user = userEvent.setup();
    renderGate();
    await user.tab();
    expect(document.activeElement).toBe(key());
  });
});

describe("the screen is never remounted", () => {
  it("keeps the screen's state while a capability arrives and leaves", () => {
    const mounts = vi.fn();
    function Counting() {
      useEffect(() => {
        mounts();
      }, []);
      return <button type="button">typed into</button>;
    }
    const { rerender } = render(host([], <Counting />));
    for (const wrappers of [[support], [], [support]])
      rerender(host(wrappers, <Counting />));
    expect(mounts).toHaveBeenCalledTimes(1);
  });

  it("draws the capability beside the screen, not around it", () => {
    const probe = {
      ...support,
      id: "probe",
      order: 1,
      Gate: () => <output data-testid="gate">gate</output>,
    };
    renderGate([probe]);
    const gate = screen.getByTestId("gate");
    const page = screen.getByTestId("screen");
    expect(gate.contains(page)).toBe(false);
    expect(page.contains(gate)).toBe(false);
  });
});

describe("the route the screen declares", () => {
  it("reaches the gate side, and is forgotten when the screen goes", () => {
    function Reads() {
      return <output data-testid="route">{useGateRoute() ?? "none"}</output>;
    }
    const reader = { ...support, id: "reader", order: 1, Gate: Reads };
    const { unmount } = renderGate([reader], "/setup/identity");
    expect(screen.getByTestId("route").textContent).toBe("/setup/identity");
    unmount();
  });
});
