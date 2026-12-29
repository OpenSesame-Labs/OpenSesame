/** @vitest-environment jsdom */

/**
 * What the help key on the screens in front of the shell opens (ADR 0166): the
 * same Support sheet, offline, listing the tutorials written for the screen.
 */

import type { ShellWrapperContribution } from "@opensesame/app-core/lib/capabilities/runtime-contract.js";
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

const support: ShellWrapperContribution = {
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

function host(
  wrappers: readonly ShellWrapperContribution[],
  children: ReactNode,
) {
  return (
    <MemoryRouter>
      <GateHost wrappers={wrappers}>{children}</GateHost>
    </MemoryRouter>
  );
}
function renderGate(
  wrappers: readonly ShellWrapperContribution[] = [support],
  route = door,
  seat = true,
) {
  return render(host(wrappers, <Screen route={route} seat={seat} />));
}

const key = () => screen.getByRole("button", { name: "Support" });
/** The written-help row a title belongs to. */
function articleOf(title: HTMLElement): HTMLElement {
  const row = title.closest("article");
  if (!row) throw new Error("no written-help row around the title");
  return row;
}

describe("what the key opens", () => {
  async function open(route: string) {
    const user = userEvent.setup();
    renderGate([support], route);
    await user.click(key());
    await screen.findByRole("tab", { name: "Tutorials" });
    const sheet = await screen.findByRole("dialog", {
      name: "Support",
      busy: false,
    });
    expect(within(sheet).queryByText("About this project")).toBeNull();
    expect(sheet.querySelector(".support__project-links")).toBeNull();
    return { user, sheet };
  }

  it("is the Support sheet, with the written help to search and no model to ask", async () => {
    const { sheet } = await open("/unlock/door");
    expect(
      await within(sheet).findByLabelText("Search the written help"),
    ).toBeTruthy();
    expect(
      within(sheet).queryByRole("button", { name: /download/i }),
    ).toBeNull();
  });

  it("lists the tutorials written for this gate and none of the shell's", async () => {
    const { user, sheet } = await open("/unlock/door");
    await user.click(within(sheet).getByRole("tab", { name: "Tutorials" }));
    const rows = sheet.querySelectorAll("[data-tutorial]");
    expect([...rows].map((row) => row.getAttribute("data-tutorial"))).toEqual([
      "gate.front-door",
      "gate.guest",
      "gate.features",
      "gate.join",
    ]);
  });

  it("lists the typed-key tutorials on the unlock form, and not the door's", async () => {
    const { user, sheet } = await open("/unlock/form");
    await user.click(within(sheet).getByRole("tab", { name: "Tutorials" }));
    const ids = [...sheet.querySelectorAll("[data-tutorial]")].map((row) =>
      row.getAttribute("data-tutorial"),
    );
    expect(ids).toContain("gate.unlock");
    expect(ids).not.toContain("gate.front-door");
    expect(ids).not.toContain("gate.unlock.passkey");
  });

  it("asks the shell's questions nowhere: the Ask tab is the gate's own", async () => {
    const { user, sheet } = await open("/unlock/door");
    await user.click(
      within(sheet).getByRole("tab", { name: /^(Ask|Search)$/ }),
    );
    const questions = await within(sheet).findByRole("region", {
      name: "Questions",
    });
    const titles = within(questions)
      .getAllByRole("button")
      .map((button) => button.textContent ?? "");
    expect(titles).not.toContain("Where do I lock the vault?");
    expect(titles).toContain("Create your vault");
  });

  it("offers a Show me for written help only where its screen can start the tour", async () => {
    const form = await open("/unlock/form");
    await form.user.click(
      within(form.sheet).getByRole("tab", { name: /^(Ask|Search)$/ }),
    );
    const unlock = await within(form.sheet).findByText(
      "How do I unlock the vault?",
    );
    expect(
      within(articleOf(unlock)).queryByRole("button", { name: "Show me" }),
    ).not.toBeNull();
    cleanup();
    const door = await open("/unlock/door");
    await door.user.click(
      within(door.sheet).getByRole("tab", { name: /^(Ask|Search)$/ }),
    );
    const written = await within(door.sheet).findByText(
      "How do I unlock the vault?",
    );
    expect(
      within(articleOf(written)).queryByRole("button", { name: "Show me" }),
    ).toBeNull();
  });
});

describe("the first-vault sealing handoff", () => {
  const guide = (
    status: "running" | "waiting" | "done",
    target?: string,
  ): GuideRuntimeSnapshot =>
    // SAFETY: this fixture supplies every field the sealing-state helper reads.
    ({
      status,
      goal: "gate.front-door",
      tour: target
        ? { target, message: "Seal the vault.", step: 1, count: 8 }
        : null,
    }) as GuideRuntimeSnapshot;

  it("disarms when Exit finishes the guide before sealing", () => {
    expect(
      firstVaultSealingState(true, guide("done", "unlock.create"), false),
    ).toBe(false);
  });

  it("arms on the action target used by the last create-page step", () => {
    expect(
      firstVaultSealingState(false, guide("waiting", "unlock.create"), false),
    ).toBe(true);
  });

  it("keeps the simultaneous successful-unlock handoff armed", () => {
    expect(firstVaultSealingState(true, guide("done"), true)).toBe(true);
  });

  it("does not arm an unrelated unlock from an earlier guide step", () => {
    expect(
      firstVaultSealingState(
        false,
        guide("waiting", "unlock.local-only"),
        true,
      ),
    ).toBe(false);
  });

  it("disarms when Back leaves the live create-page walk", () => {
    expect(
      firstVaultSealingState(
        true,
        guide("waiting", "unlock.local-only"),
        false,
      ),
    ).toBe(false);
  });
});

describe("where the key sits", () => {
  it("draws one icon key in the seat the screen drew, named and titled", () => {
    renderGate();
    const button = key();
    expect(screen.getAllByRole("button", { name: "Support" })).toHaveLength(1);
    expect(
      within(screen.getByTestId("chrome")).getByRole("button", {
        name: "Support",
      }),
    ).toBe(button);
    expect(button.closest(".gate-seat")).not.toBeNull();
    expect(button.getAttribute("title")).toBe("Support");
    expect(button.className).toContain("icon-btn");
    // An icon and no painted verb (docs/design/controls.md).
    expect(button.textContent).toBe("");
  });

  it("is not drawn, and does not float, where the screen drew no seat", () => {
    renderGate([support], door, false);
    expect(screen.queryByRole("button", { name: "Support" })).toBeNull();
  });

  it("is not drawn when no capability contributed a gate", () => {
    renderGate([]);
    expect(screen.queryByRole("button", { name: "Support" })).toBeNull();
    expect(
      screen.getByTestId("chrome").querySelector(".gate-seat"),
    ).not.toBeNull();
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
