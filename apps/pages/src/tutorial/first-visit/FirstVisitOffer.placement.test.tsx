/** @vitest-environment jsdom */
import {
  forgetSessionAnswers,
  rememberTourAnswered,
  screenAnsweredThisSession,
  setGuidanceMode,
} from "@opensesame/app-core/lib/guidance.js";
import { subscribeToasts } from "@opensesame/app-core/lib/notice-toast.js";
import { mountGuideTarget } from "@opensesame/app-core/tutorial/registry/targets.js";
import { act, fireEvent, render, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerLegacyShell } from "../../components/legacy-sections.test-support.js";
import { resetFirstVaultHandoff } from "../first-vault-handoff.js";
import { enterGate } from "../gate-presence.js";
import { GateHost } from "../gate-seat.js";
import { SupportContext } from "../support-context.js";
import { stubSupportController } from "../support-controller.test-support.js";
import { FirstVisitOffer, firstVisitSeams } from "./FirstVisitOffer.js";
import {
  mount as mountOffer,
  offered,
  seat,
  settle,
  setupOffers,
  store,
  visit,
} from "./FirstVisitOffer.test-support.js";

const originalSeams = { ...firstVisitSeams };

function attachShell() {
  firstVisitSeams.outside = originalSeams.outside;
  document.body.append(seat);
}

function host(name: string): HTMLElement {
  const node = document.createElement("div");
  node.dataset.firstVisitOffer = name;
  document.body.append(node);
  return node;
}

function mount(route: string, gateScreen = false) {
  const controller = stubSupportController(route);
  const view = mountOffer(controller.support, gateScreen ? "gate" : "offer");
  settle();
  return { ...controller, view };
}

beforeEach(() => {
  // Gate scenarios assume the device already holds a vault.
  firstVisitSeams.outside = () => false;
});
afterEach(() => {
  resetFirstVaultHandoff();
  for (const item of document.querySelectorAll("[data-first-visit-offer]"))
    item.remove();
});

setupOffers({ shell: false });

it("starts nothing on a gate while no vault is open", () => {
  setGuidanceMode("auto");
  firstVisitSeams.outside = () => true;
  for (const route of ["/unlock/door", "/unlock/form", "/setup/choose"]) {
    const { started, view } = mount(route, true);
    expect(started, route).toHaveLength(0);
    view.unmount();
  }
});

it("uses the shell seat, keeps focus, and returns it after a declined offer", () => {
  const seat = host("shell");
  const previous = document.createElement("button");
  document.body.append(previous);
  previous.focus();
  const toasts = vi.fn();
  const stop = subscribeToasts(toasts);
  try {
    mount("/settings/danger");
    expect(toasts).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(previous);
    const offer = within(seat).getByRole("complementary", {
      name: "Tour Settings: Danger walkthrough",
    });
    expect(offer.textContent).toContain("Tour Settings: Danger · ");
    const dismiss = within(offer).getByRole("button", { name: "Not now" });
    dismiss.focus();
    fireEvent.click(dismiss);
    expect(document.activeElement).toBe(previous);
    expect(seat.children).toHaveLength(0);
  } finally {
    stop();
    previous.remove();
  }
});

it("prefers the screen's specific seat over the shell fallback", () => {
  const shell = host("shell");
  const specific = host("");
  mount("/settings/danger");
  expect(specific.textContent).toContain("Tour Settings: Danger");
  expect(shell.children).toHaveLength(0);
});

it("uses the gate seat even while a background shell has another seat", () => {
  const shell = host("shell");
  const specific = host("");
  const gate = host("gate");
  mount("/setup/choose", true);
  expect(gate.textContent).toContain("Set up passwords");
  expect(shell.children).toHaveLength(0);
  expect(specific.children).toHaveLength(0);
});

it("takes the old route's offer away when the person leaves it", () => {
  const seat = host("shell");
  const controller = mount("/settings/danger");
  expect(seat.textContent).toContain("Tour Settings: Danger");
  act(() => controller.set({ route: "/settings/vaults" }));
  expect(seat.children).toHaveLength(0);
});

it("waits while a step that holds the screen is drawn, in either mode", () => {
  firstVisitSeams.modalOpen = originalSeams.modalOpen;
  for (const mode of ["offer", "auto"] as const) {
    setGuidanceMode(mode);
    forgetSessionAnswers();
    const seat = host("shell");
    const step = document.createElement("div");
    step.dataset.holdsTour = "";
    document.body.append(step);
    const { started, view } = mount("/settings/danger");
    act(() => vi.advanceTimersByTime(firstVisitSeams.retryMs * 5));
    expect(seat.children, mode).toHaveLength(0);
    expect(started, mode).toHaveLength(0);
    step.remove();
    settle(firstVisitSeams.retryMs);
    expect(seat.children.length + started.length, mode).toBe(1);
    view.unmount();
    seat.remove();
  }
});

it("waits for a late seat rather than putting a toast over the page", () => {
  const toasts = vi.fn();
  const stop = subscribeToasts(toasts);
  try {
    mount("/settings/danger");
    expect(toasts).not.toHaveBeenCalled();
    const seat = host("shell");
    settle(firstVisitSeams.retryMs);
    expect(seat.textContent).toContain("Tour Settings: Danger");
  } finally {
    stop();
  }
});

it("holds a shell offer during a gate and resumes it after the gate leaves", () => {
  const shell = host("shell");
  const gate = host("gate");
  mount("/settings/danger");
  expect(shell.textContent).toContain("Tour Settings: Danger");
  let leave = () => {};
  act(() => {
    leave = enterGate();
  });
  expect(shell.children).toHaveLength(0);
  const gateView = mount("/setup/choose", true).view;
  expect(gate.textContent).toContain("Set up passwords");
  expect(shell.children).toHaveLength(0);
  act(() => {
    gateView.unmount();
    leave();
  });
  settle();
  expect(gate.children).toHaveLength(0);
  expect(shell.textContent).toContain("Tour Settings: Danger");
});

it("keeps the gate's input mounted while an offer replaces the background shell offer", () => {
  const shell = host("shell");
  const shellController = stubSupportController("/settings/danger");
  const gateController = stubSupportController("/setup/choose");
  const view = render(
    <SupportContext.Provider value={shellController.support}>
      <FirstVisitOffer />
    </SupportContext.Provider>,
  );
  settle();
  expect(shell.textContent).toContain("Tour Settings: Danger");
  view.rerender(
    <>
      <SupportContext.Provider value={shellController.support}>
        <FirstVisitOffer />
      </SupportContext.Provider>
      <GateHost wrappers={[]}>
        <input aria-label="Gate draft" defaultValue="kept" />
        <SupportContext.Provider value={gateController.support}>
          <FirstVisitOffer gateScreen />
        </SupportContext.Provider>
      </GateHost>
    </>,
  );
  const draft = document.querySelector<HTMLInputElement>(
    '[aria-label="Gate draft"]',
  );
  expect(draft).not.toBeNull();
  expect(shell.children).toHaveLength(0);
  settle();
  const seat = document.querySelector<HTMLElement>(
    '[data-first-visit-offer="gate"]',
  );
  if (!seat) throw new Error("Gate has no seat");
  expect(seat.textContent).toContain("Set up passwords");
  expect(document.querySelector('[aria-label="Gate draft"]')).toBe(draft);
  expect(draft?.value).toBe("kept");
  fireEvent.click(within(seat).getByRole("button", { name: "Not now" }));
  expect(document.querySelector('[aria-label="Gate draft"]')).toBe(draft);
  expect(draft?.value).toBe("kept");
});

it("prefers the current gate's own host over a background screen and the fallback seat", () => {
  const background = host("github");
  const controller = stubSupportController("/setup/choose");
  const view = render(
    <GateHost wrappers={[]}>
      <input aria-label="Gate draft" defaultValue="kept" />
      <div data-first-visit-offer="" data-first-visit-return="setup.finish" />
      <SupportContext.Provider value={controller.support}>
        <FirstVisitOffer gateScreen />
      </SupportContext.Provider>
    </GateHost>,
  );
  settle();
  const local = view.container.querySelector<HTMLElement>(
    '.gate-offer-frame__body [data-first-visit-offer=""]',
  );
  const fallback = view.container.querySelector<HTMLElement>(
    '[data-first-visit-offer="gate"]',
  );
  expect(local?.textContent).toContain("Set up passwords");
  expect(background.children).toHaveLength(0);
  expect(fallback?.children).toHaveLength(0);
  expect(view.getByLabelText("Gate draft")).toHaveProperty("value", "kept");
});

it("waits for a page host before offering GitHub setup", ({
  onTestFinished,
}) => {
  attachShell();
  onTestFinished(registerLegacyShell());
  const detach = mountGuideTarget("connections.github.method", seat);
  onTestFinished(detach);
  visit("/settings/connections/github", {}, "stack");
  expect(offered()).toBeNull();
  seat.dataset.firstVisitOffer = "github";
  settle(firstVisitSeams.retryMs);
  expect(offered()).toBeTruthy();
});

/**
 * What a device that never chose a mode gets (ADR 0221): the screen's tour
 * starts on first visit unless a script drives the browser.
 */
describe("the first-visit default", () => {
  beforeEach(() => {
    attachShell();
    // Undo the outer chosen "offer": these cases start from nothing chosen.
    store(null);
    firstVisitSeams.driven = () => false;
  });

  it.each([
    ["a new device", null],
    ["an unchosen auto", { mode: "auto", chosen: false }],
    // Left behind by the build that made tutorials opt-in by default.
    ["an unchosen off", { mode: "off", chosen: false }],
  ])("starts the screen's tour itself on %s", (_name, record) => {
    store(record && JSON.stringify(record));
    expect(visit().started).toHaveLength(1);
    expect(offered()).toBeNull();
  });

  it("starts a new screen’s tour even after a different walkthrough", () => {
    rememberTourAnswered("vault.item.first");
    expect(visit().started).toHaveLength(1);
    expect(offered()).toBeNull();
  });

  it("does not consume the editor visit while the previous tour is still loading", () => {
    const { set, started } = visit("/vault", {}, "stack");
    expect(started).toHaveLength(1);
    set({ guideReserved: true, route: "/vault/list" });
    expect(screenAnsweredThisSession("/vault/list")).toBe(false);
  });

  function openEditor(fresh: boolean) {
    const form = document.createElement("form");
    form.dataset.freshAccount = String(fresh);
    seat.append(form);
    firstVisitSeams.editing = () => true;
    return visit("/vault/list", {}, "stack").started;
  }

  it("starts at the name if the first account opened before the tour", () => {
    const started = openEditor(true);
    expect(started).toHaveLength(1);
    expect(started[0]?.source).toContain('focus "item.editor.name"');
    expect(started[0]?.source).not.toContain("navigate");
  });

  it("leaves an account alone once typing has begun", () => {
    expect(openEditor(false)).toHaveLength(0);
  });

  it("keeps starting on every new screen when a person chose that", () => {
    setGuidanceMode("auto");
    rememberTourAnswered("vault.item.first");
    expect(visit().started).toHaveLength(1);
  });

  it("offers instead of starting when a script drives the browser", () => {
    firstVisitSeams.driven = () => true;
    expect(visit().started).toHaveLength(0);
    expect(offered()).not.toBeNull();
  });

  it("honours a chosen auto even in a driven browser", () => {
    firstVisitSeams.driven = () => true;
    setGuidanceMode("auto");
    expect(visit().started).toHaveLength(1);
  });

  it("stays quiet when a person chose to be asked first", () => {
    setGuidanceMode("off");
    expect(visit().started).toHaveLength(0);
    expect(offered()).toBeNull();
  });
});
