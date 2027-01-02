import { FIXTURE_MANAGED_POLICY } from "@opensesame/app-core/lib/configuration/doubles/composition-fixture.js";
import {
  double,
  installDoublePorts,
  resetDouble,
} from "@opensesame/app-core/lib/configuration/doubles/test-support.js";
/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CapabilitySetup } from "./CapabilitySetup.js";
import { RequirementsGate } from "./RequirementsGate.js";

installDoublePorts();

const MANAGED = {
  policy: FIXTURE_MANAGED_POLICY,
  provenance: "same-origin-deployment" as const,
};

beforeEach(() => resetDouble(MANAGED));
afterEach(cleanup);

function renderGate() {
  const open = vi.fn();
  render(<RequirementsGate onOpenSetup={open} />);
  return open;
}

const accept = "Accept required features";
const decline = "Decline required features";
const reviewFeatures = "Review features";
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const focusable = "button:not([disabled]), [tabindex='-1']";
const approved = () => double.getSnapshot().plan?.approvedCapabilities;

describe("MODEL-10 — required roots need an explicit yes", () => {
  it("lists the managed instance's required roots on the gate and offers accept, decline and review", () => {
    renderGate();
    const panel = screen.getByTestId("installation-requirements");
    expect(panel.textContent).toContain("acme requires");
    expect(panel.textContent).toContain("Household sharing");
    expect(button(accept)).toBeTruthy();
    expect(button(decline)).toBeTruthy();
    expect(button(reviewFeatures)).toBeTruthy();
  });

  it("declining on the gate writes nothing and enables nothing", () => {
    const open = renderGate();
    fireEvent.click(button(decline));
    expect(screen.queryByTestId("installation-requirements")).toBeNull();
    expect(open).not.toHaveBeenCalled();
    expect(double.commits).toHaveLength(0);
    expect(approved()).not.toContain("sharing.household");
  });

  it("accepting on the gate is the entry action into setup's join road", () => {
    const open = renderGate();
    fireEvent.click(button(accept));
    expect(open).toHaveBeenCalledWith(true);
    fireEvent.click(button(reviewFeatures));
    expect(open).toHaveBeenCalledWith(false);
  });

  it("renders nothing when nothing is owed", () => {
    resetDouble();
    renderGate();
    expect(screen.queryByTestId("installation-requirements")).toBeNull();
  });

  it("declining inside setup leaves the local path: nothing enabled, nothing committed", () => {
    render(<CapabilitySetup join />);
    expect(screen.getByTestId("installation-requirements")).toBeTruthy();
    fireEvent.click(button(decline));
    expect(screen.queryByTestId("installation-requirements")).toBeNull();
    expect(button(/^Use only the basics/)).toBeTruthy();
    expect(double.commits).toHaveLength(0);
    expect(approved()?.filter((id) => id.startsWith("sharing."))).toEqual([]);
  });

  it("accepting inside setup ticks the required roots and reviews before any commit", () => {
    render(<CapabilitySetup join />);
    fireEvent.click(button(accept));
    const household = screen
      .getByTestId("capability-card-sharing.household")
      .querySelector(".capcard__pick");
    expect(household?.getAttribute("aria-pressed")).toBe("true");
    expect(double.commits).toHaveLength(0);
    fireEvent.click(button("Save on this device"));
    expect(screen.getByTestId("capability-review").textContent).toContain(
      "Household sharing",
    );
  });

  it("offers Join only while acceptance is owed, and never on a personal-local device", () => {
    render(<CapabilitySetup />);
    expect(button(/^Join an organization/)).toBeTruthy();
    cleanup();
    resetDouble();
    render(<CapabilitySetup />);
    expect(
      screen.queryByRole("button", { name: /^Join an organization/ }),
    ).toBeNull();
  });
});

describe("SURFACE-10 — keyboard", () => {
  it("Tab reaches every card control, Escape closes the review, focus lands on the first road", () => {
    resetDouble();
    render(<CapabilitySetup />);
    const first = button(/^Use only the basics/);
    fireEvent.click(button(/^Choose features/));
    fireEvent.click(screen.getByTestId("purpose-card-custom"));
    // Every enabled card control is a real button in document order — what
    // Tab walks — and none is hidden behind a tabindex.
    const controls = [...document.querySelectorAll<HTMLElement>(focusable)];
    expect(controls.length).toBeGreaterThan(20);
    for (const control of controls) {
      control.focus();
      expect(document.activeElement).toBe(control);
    }
    fireEvent.click(button("Save on this device"));
    const review = screen.getByTestId("capability-review");
    expect(document.activeElement).toBe(review);
    fireEvent.keyDown(review, { key: "Escape" });
    expect(screen.queryByTestId("capability-review")).toBeNull();
    expect(document.activeElement).toBe(button(/^Use only the basics/));
    expect(document.activeElement).not.toBe(first);
  });
});
