import { capabilityPorts } from "@opensesame/app-core/lib/configuration/capabilities-ports.js";
/** @vitest-environment jsdom */
import { FIXTURE_MANAGED_POLICY } from "@opensesame/app-core/lib/configuration/doubles/composition-fixture.js";
import {
  double,
  installDoublePorts,
  resetDouble,
} from "@opensesame/app-core/lib/configuration/doubles/test-support.js";
import { clearNotices, listNotices } from "@opensesame/app-core/lib/notices.js";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectInTray, inTray } from "../../components/tray.test-support.js";
import { FeaturesPanel, capabilitiesPanelSeams } from "./FeaturesPanel.js";
import { SettingsFileContext } from "./files/context.js";
import {
  InstanceCapabilitiesPanel,
  instancePanelSeams,
} from "./InstanceCapabilitiesPanel.js";
import {
  PERSONAL_SELECTION,
  installPanelFixture,
  panelVault,
  renderPanel,
} from "./settings-panels.test-support.js";

installDoublePorts();
installPanelFixture();

const tools = "Agent tools (WebMCP)";
const signIn = "Federated sign-in";
const toggle = (name: string) => screen.getByRole("switch", { name });
const instancePolicy = { name: "Instance policy" };

async function toggleAndCommit(name: string) {
  renderPanel();
  fireEvent.click(toggle(name));
  expect(screen.queryByTestId("capability-review")).toBeNull();
  await waitFor(() => expect(double.commits).toHaveLength(1));
  expect(double.disabled).toHaveLength(0);
  return double.commits[0]?.draft.selectedOptional;
}

describe("switches — the reviewed change, from a section or a tile", () => {
  it("shows a running capability as on, and no always-on one as a switch", () => {
    renderPanel();
    expect(toggle(tools).getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByRole("switch", { name: "Passwords" })).toBeNull();
    // The page draws one list; there is no second one to disagree with it.
    expect(
      screen.queryByRole("list", { name: "Optional capabilities" }),
    ).toBeNull();
  });

  it("switching a capability off commits in place with the root removed", async () => {
    expect(await toggleAndCommit(tools)).toEqual(["vault.passkey-records"]);
  });

  it("switching a capability on commits in place with the root added — a choice is not one-way", async () => {
    expect(await toggleAndCommit(signIn)).toContain("identity.federation");
  });

  it("trays a refused commit and marks the panel, then clears it on a good one", async () => {
    // SAFETY: fixture constructed in this test matches the declared contract the panel reads.
    const refused = { status: "refused", reason: "policy" } as never;
    const commit = vi
      .spyOn(capabilityPorts.compositionStore, "commit")
      .mockResolvedValueOnce(refused);
    renderPanel();
    fireEvent.click(toggle(signIn));
    await expectInTray("refused · policy");
    expect(screen.getByRole("img", { name: "refused · policy" })).toBeTruthy();
    commit.mockRestore();
    fireEvent.click(toggle(signIn));
    await waitFor(() =>
      expect(
        screen.queryByRole("img", { name: "refused · policy" }),
      ).toBeNull(),
    );
  });

  it("gives every commit its own revision, even when the clock does not move", async () => {
    // Browser clock clamping can give successive commits the same timestamp.
    capabilitiesPanelSeams.now = () => "2026-09-10T00:00:00.000Z";
    renderPanel();
    fireEvent.click(toggle(signIn));
    await waitFor(() => expect(double.commits).toHaveLength(1));
    fireEvent.click(await screen.findByRole("switch", { name: tools }));
    await waitFor(() => expect(double.commits).toHaveLength(2));
    expect(double.commits[1]?.draft.revision).not.toEqual(
      double.commits[0]?.draft.revision,
    );
    expect(double.commits[1]?.receipt.selectionRevision).toEqual(
      double.commits[1]?.draft.revision,
    );
  });

  it("says a reload is owed while an unloaded module is still evaluated here", () => {
    resetDouble({
      selection: {
        ...PERSONAL_SELECTION,
        selectedOptional: ["vault.passkey-records"],
      },
      evaluatedModuleIds: ["agents.webmcp/runtime"],
    });
    renderPanel();
    expect(screen.getByTestId("capabilities-restart").textContent).toContain(
      "reload",
    );
    fireEvent.click(screen.getByRole("button", { name: "Reload now" }));
    expect(capabilitiesPanelSeams.reload).toHaveBeenCalled();
  });

  it("has no Visual / Source / Effective toggle and no key to a text view of itself", () => {
    const openFile = vi.fn();
    render(
      <MemoryRouter>
        <SettingsFileContext.Provider value={{ openFile }}>
          <FeaturesPanel />
        </SettingsFileContext.Provider>
      </MemoryRouter>,
    );
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(
      screen.queryByTestId("capability-source-installation-selection"),
    ).toBeNull();
    // The page is how its documents are seen; neither it nor the operator's
    // policy section carries a key that opens their YAML.
    expect(
      screen.queryByRole("button", { name: /^Open .*\.yaml$/ }),
    ).toBeNull();
    expect(openFile).not.toHaveBeenCalled();
  });
});

describe("SURFACE-06 — a member never sees policy controls", () => {
  it("shows the instance policy only to the operator of a personal-local device in the personal tomb", () => {
    renderPanel();
    expect(screen.getByRole("link", instancePolicy).getAttribute("href")).toBe(
      "/settings/features/instance-policy",
    );
    expect(screen.queryByTestId("purpose-card-personal")).toBeNull();
  });

  it("hides it from a guest and from any other tomb", () => {
    for (const current of [
      { tomb: "personal", guest: true },
      { tomb: "project-4f2a", guest: false },
    ]) {
      panelVault.current = current;
      renderPanel();
      expect(screen.queryByRole("link", instancePolicy)).toBeNull();
      cleanup();
    }
  });

  it("hides it from a member of a managed instance", () => {
    resetDouble({
      policy: FIXTURE_MANAGED_POLICY,
      provenance: "same-origin-deployment",
    });
    renderPanel();
    expect(screen.queryByRole("link", instancePolicy)).toBeNull();
    expect(screen.queryByTestId("purpose-card-personal")).toBeNull();
    expect(screen.queryByRole("button", { name: /Personal/ })).toBeNull();
  });
});

describe("the instance policy when a preset is refused", () => {
  const sentence = "The policy file could not be written.";
  const original = { ...instancePanelSeams };
  beforeEach(clearNotices);
  afterEach(() => {
    Object.assign(instancePanelSeams, original);
    clearNotices();
  });

  function choosePersonal(save: typeof instancePanelSeams.save) {
    instancePanelSeams.save = save;
    render(<InstanceCapabilitiesPanel />);
    fireEvent.click(screen.getByTestId("purpose-card-personal"));
  }

  function head() {
    const found = screen
      .getByTestId("instance-capabilities-panel")
      .querySelector<HTMLElement>(".capsection__head");
    if (!found) throw new Error("no section head");
    return within(found);
  }

  it("marks the section head with the sentence and trays it", async () => {
    choosePersonal(async () => {
      throw new Error(sentence);
    });
    await waitFor(() =>
      expect(head().getByRole("img", { name: sentence })).toBeTruthy(),
    );
    await waitFor(() => expect(inTray(sentence)).toBe(true));
  });

  it("wears no mark and raises nothing when the preset is stored", async () => {
    const save = vi.fn(async () => undefined);
    choosePersonal(save);
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(head().queryByRole("img", { name: sentence })).toBeNull();
    expect(listNotices()).toHaveLength(0);
  });
});
