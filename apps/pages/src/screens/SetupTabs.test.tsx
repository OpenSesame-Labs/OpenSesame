import { installDoublePorts } from "@opensesame/app-core/lib/configuration/doubles/test-support.js";
import { resolveGuideTargetElement } from "@opensesame/app-core/tutorial/registry/targets.js";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SETUP_PANEL_FIXTURE } from "./capabilities/setup-panel-fixture.js";
import { SetupScreen, setupScreenDependencies } from "./SetupScreen.js";
import { SetupBrand } from "./setup/SetupBrand.js";
import { SetupTabList } from "./setup/SetupTabList.js";
import {
  clearInstallOffer,
  openSetup,
  resetSetupScreen,
  selectedTab,
} from "./setup/test-harness.js";
import { createSetupSeams } from "./setup/test-seams.js";
import { setupRoute } from "./setup/use-setup-route.js";
import { useRovingTabs } from "./use-roving-tabs.js";

afterEach(cleanup);

const tab = (name: string) => screen.getByRole("tab", { name });
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const labels = () => screen.getAllByRole("tab").map((item) => item.textContent);
const expectIdentity = () =>
  expect(tab("identity").getAttribute("aria-selected")).toBe("true");

describe("the tabs and their skips (ADR 0114)", () => {
  installDoublePorts();
  const seams = createSetupSeams();
  // The fixture registers three panels after the built-in capabilities tab.
  beforeEach(() => resetSetupScreen(seams));
  afterEach(clearInstallOffer);

  function expectNoNext() {
    expect(screen.queryByRole("button", { name: "Next step" })).toBeNull();
  }

  function expectSkipped(...skipped: string[]) {
    expect(seams.completeSetup).toHaveBeenCalledWith({
      ways: [],
      service: false,
      skipped,
    });
  }

  it("walks from capabilities to the last registered panel as steps are skipped, recording each", async () => {
    const onDone = openSetup();
    for (const label of ["Features", "connectors", "identity", "mfa"]) {
      expect(selectedTab()).toBe(label);
      fireEvent.click(button("Skip this step"));
    }
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expectSkipped("capabilities", "connectors", "identity", "mfa");
  });

  it("skip all finishes from wherever the tour is", async () => {
    const onDone = openSetup();
    fireEvent.click(tab("mfa"));
    expect(selectedTab()).toBe("mfa");
    fireEvent.click(button("Skip all"));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expectSkipped("mfa");
  });

  it("lands on a named tab when a road asks for it", () => {
    render(<SetupScreen step="identity" onDone={vi.fn()} />);
    expect(selectedTab()).toBe("identity");
    expectIdentity();
  });

  it("back returns to the previous step without recording a skip", () => {
    openSetup();
    fireEvent.click(button("Next step"));
    expect(selectedTab()).toBe("connectors");
    fireEvent.click(button("Previous step"));
    expect(selectedTab()).toBe("Features");
    expect(seams.completeSetup).not.toHaveBeenCalled();
    expect(button("Previous step")).toHaveProperty("disabled", true);
  });

  it("next advances without calling anything skipped, and stops at the last panel", () => {
    openSetup();
    fireEvent.click(button("Next step"));
    expect(selectedTab()).toBe("connectors");
    fireEvent.click(button("Next step"));
    expect(selectedTab()).toBe("identity");
    // Browsing is not skipping: the record only hears from Skip and Skip all.
    fireEvent.click(button("Skip all"));
    expectSkipped("identity", "mfa");
    fireEvent.click(tab("mfa"));
    expectNoNext();
  });

  it("shows only the capabilities tab until a capability registers a panel", () => {
    setupScreenDependencies.useSetupPanels = () => [];
    openSetup();
    expect(labels()).toEqual(["Features"]);
    expectNoNext();
    expect(screen.getByTestId("capability-setup")).toBeTruthy();
  });

  it("stays on the chosen tab when a panel before it arrives late", () => {
    const late = SETUP_PANEL_FIXTURE.filter(({ id }) => id !== "connectors");
    setupScreenDependencies.useSetupPanels = () => late;
    const view = render(<SetupScreen onDone={vi.fn()} />);
    fireEvent.click(button(/^Custom$/));
    fireEvent.click(tab("identity"));
    setupScreenDependencies.useSetupPanels = () => SETUP_PANEL_FIXTURE;
    view.rerender(<SetupScreen onDone={vi.fn()} />);
    expect(tab("connectors")).toBeTruthy();
    expect(selectedTab()).toBe("identity");
  });

  it("orders contributed panels by `order`, then id, and lands on an unknown step at the top", () => {
    render(<SetupScreen step="nothing-like-this" onDone={vi.fn()} />);
    expect(selectedTab()).toBe("Features");
    expect(labels()).toEqual(["Features", "connectors", "identity", "mfa"]);
  });
});

describe("the setup tab strip", () => {
  const tabs = ["capabilities", "identity"].map((id) => ({ id, tab: id }));
  const strip = () => screen.getByRole("tablist", { name: "Setup step" });
  function renderStrip(index = 0) {
    const props = { index, select: vi.fn() };
    function Strip() {
      const { tabProps } = useRovingTabs({ count: tabs.length, ...props });
      return <SetupTabList tabs={tabs} tabProps={tabProps} {...props} />;
    }
    render(<Strip />);
    return props.select;
  }

  it("is one tablist with a tab for each concern, the selected one the roving stop", () => {
    renderStrip(1);
    expect(strip().querySelectorAll('[role="tab"]')).toHaveLength(2);
    expectIdentity();
    expect(tab("identity").tabIndex).toBe(0);
    expect(tab("capabilities").tabIndex).toBe(-1);
  });

  it("selects a tab on press and walks the strip with the arrow keys", () => {
    const select = renderStrip();
    fireEvent.click(tab("identity"));
    expect(select).toHaveBeenLastCalledWith(1);
    select.mockClear();
    fireEvent.keyDown(tab("capabilities"), { key: "ArrowRight" });
    expect(select).toHaveBeenLastCalledWith(1);
  });

  it("is the setup.tabs control a tutorial points at", () => {
    renderStrip();
    expect(resolveGuideTargetElement("setup.tabs")).toBe(strip());
  });
});

describe("the wordmark of a setup-framed screen", () => {
  it("keeps a seat beside it for the help key (ADR 0166)", () => {
    const { container } = render(<SetupBrand />);
    expect(container.querySelector(".setup__wordmark")).not.toBeNull();
    const seat = container.querySelector(".gate-seat");
    expect(seat).not.toBeNull();
    // With no support capability the seat stays empty.
    expect(seat?.childElementCount).toBe(0);
  });
});

describe("setup's route", () => {
  it("is the choice of a configuration before the ceremony", () => {
    for (const id of [undefined, "identity"])
      expect(setupRoute("choose", id)).toBe("/setup/choose");
  });

  it("is the tab on screen, for the tabs that have a tutorial", () => {
    for (const id of ["capabilities", "identity", "connectors"])
      expect(setupRoute("ceremony", id)).toBe(`/setup/${id}`);
  });

  it("is setup itself for a tab with none, so no other tab's tour is offered on it", () => {
    for (const id of ["mfa", "local-ai", undefined])
      expect(setupRoute("ceremony", id)).toBe("/setup");
  });
});
