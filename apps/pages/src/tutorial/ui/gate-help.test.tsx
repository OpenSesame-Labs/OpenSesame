/** @vitest-environment jsdom */

/**
 * What the help key on the screens in front of the shell opens (ADR 0166): the
 * same Support sheet, offline, listing the tutorials written for the screen.
 */

import type { ShellWrapperContribution } from "@opensesame/app-core/lib/capabilities/runtime-contract.js";
import {
  FIRST_VAULT_SIGN_IN_PASSKEY_STEPS,
  FIRST_VAULT_SIGN_IN_PIN_STEPS,
} from "@opensesame/app-core/tutorial/registry/first-vault-guide.js";
import { registerTutorialRealm } from "@opensesame/app-core/tutorial/registry/optional-tutorials.test-support.js";
import type { GuideRuntimeSnapshot } from "@opensesame/guide-runtime";
import { fakeAgentAlwaysUnavailable } from "@opensesame/support-agent";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GateHelpSeat, GateHost } from "../gate-seat.js";
import { supportSessionSeams, useSupportRoute } from "../session.js";
import {
  SupportGate,
  firstVaultDisplayedGateStep,
  firstVaultSealingState,
  supportGateSeams,
} from "./SupportGate.js";
import { buildEngine } from "./support-test-engine.js";

const original = { ...supportSessionSeams };
const originalGate = { ...supportGateSeams };
let revokeRealm = () => {};

beforeAll(async () => {
  await import("./SupportPanel.js");
});

beforeEach(() => {
  revokeRealm = registerTutorialRealm();
  Object.assign(supportSessionSeams, {
    onLock: () => () => {},
    clearTargets: () => {},
  });
  supportGateSeams.loadEngine = () =>
    Promise.resolve(buildEngine(fakeAgentAlwaysUnavailable("no_local_model")));
});

afterEach(() => {
  cleanup();
  revokeRealm();
  Object.assign(supportSessionSeams, original);
  Object.assign(supportGateSeams, originalGate);
});

const support: ShellWrapperContribution = {
  id: "support",
  order: 10,
  Wrapper: ({ children }) => <>{children}</>,
  Gate: SupportGate,
};

/** A gate screen: declares where it is, and draws its seat in its chrome row. */
type GateScreenProps = { route: string; seat?: boolean };

function Screen({
  route,
  seat = true,
  children,
}: GateScreenProps & { children?: ReactNode }) {
  useSupportRoute(route);
  return (
    <div data-testid="screen">
      <header data-testid="chrome">{seat ? <GateHelpSeat /> : null}</header>
      <button type="button">a road</button>
      {children}
    </div>
  );
}

function renderGate(
  wrappers: readonly ShellWrapperContribution[],
  screenProps: GateScreenProps,
) {
  return render(
    <MemoryRouter>
      <GateHost wrappers={wrappers}>
        <Screen {...screenProps} />
      </GateHost>
    </MemoryRouter>,
  );
}

/** The written-help row a title belongs to. */
function articleOf(title: HTMLElement): HTMLElement {
  const row = title.closest("article");
  if (!row) throw new Error("no written-help row around the title");
  return row;
}

describe("what the key opens", () => {
  async function open(route: string) {
    const user = userEvent.setup();
    renderGate([support], { route });
    await user.click(screen.getByRole("button", { name: "Support" }));
    const sheet = await screen.findByRole("dialog", { name: "Support" });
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
    expect(titles).toContain("New password");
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
      firstVaultSealingState(true, guide("done", "unlock.methods"), false),
    ).toBe(false);
  });

  it("arms on the action target used by the passkey-first step", () => {
    expect(
      firstVaultSealingState(
        false,
        guide("waiting", "unlock.seal-actions"),
        false,
      ),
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

  it("disarms when Back leaves the live sealing sequence", () => {
    expect(
      firstVaultSealingState(
        true,
        guide("waiting", "unlock.local-only"),
        false,
      ),
    ).toBe(false);
  });

  it("includes setup progress after the sign-in controller replacement", () => {
    const resumed = guide("waiting", "unlock.methods");
    expect(
      firstVaultDisplayedGateStep({
        ...resumed,
        tour: resumed?.tour
          ? {
              ...resumed.tour,
              step: 2,
              count: FIRST_VAULT_SIGN_IN_PIN_STEPS,
            }
          : null,
      }),
    ).toBe(4);
  });

  it("includes setup progress on the passkey sign-in continuation", () => {
    // The passkey road seals in one ceremony, so the same continuation
    // presents two beats; they still resume after the door's two steps.
    const resumed = guide("waiting", "unlock.local-only");
    expect(FIRST_VAULT_SIGN_IN_PASSKEY_STEPS).toBe(2);
    expect(
      firstVaultDisplayedGateStep({
        ...resumed,
        tour: resumed?.tour
          ? {
              ...resumed.tour,
              step: 1,
              count: FIRST_VAULT_SIGN_IN_PASSKEY_STEPS,
            }
          : null,
      }),
    ).toBe(3);
  });

  it("includes the fallback PIN steps after the door", () => {
    const sealed = guide("waiting", "unlock.seal");
    expect(
      firstVaultDisplayedGateStep({
        ...sealed,
        tour: sealed?.tour ? { ...sealed.tour, step: 6, count: 6 } : null,
      }),
    ).toBe(8);
  });
});
