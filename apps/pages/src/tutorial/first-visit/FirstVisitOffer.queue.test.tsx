/** @vitest-environment jsdom */
import {
  rememberTourAnswered,
  screenAnsweredThisSession,
  setGuidanceMode,
} from "@opensesame/app-core/lib/guidance.js";
import { mountGuideTarget } from "@opensesame/app-core/tutorial/registry/targets.js";
import { act } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { registerLegacyShell } from "../../components/legacy-sections.test-support.js";
import type { SupportController } from "../session.js";
import { stubSupportController } from "../support-controller.test-support.js";
import { firstVisitSeams } from "./FirstVisitOffer.js";
import {
  mount as mountOffer,
  offered,
  seat,
  settle,
  setupOffers,
  store,
  visit,
} from "./FirstVisitOffer.test-support.js";

setupOffers();
const mount = (support: SupportController) => mountOffer(support, true);

it("waits for a page host before offering GitHub setup", ({
  onTestFinished,
}) => {
  onTestFinished(registerLegacyShell());
  const detach = mountGuideTarget("connections.github.method", seat);
  onTestFinished(detach);
  mount(stubSupportController("/settings/connections/github").support);
  settle();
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
    const { started } = visit();
    expect(offered()).toBeNull();
    expect(started).toHaveLength(1);
  });

  it("starts a new screen’s tour even after a different walkthrough", () => {
    rememberTourAnswered("vault.item.first");
    const { started } = visit();
    expect(started).toHaveLength(1);
    expect(offered()).toBeNull();
  });

  it("does not consume the editor visit while the previous tour is still loading", () => {
    const { support, set, started } = stubSupportController("/vault");
    mount(support);
    settle();
    expect(started).toHaveLength(1);
    act(() => set({ guideReserved: true, route: "/vault/list" }));
    expect(screenAnsweredThisSession("/vault/list")).toBe(false);
  });

  function openEditor(fresh: boolean) {
    const form = document.createElement("form");
    form.dataset.freshAccount = String(fresh);
    seat.append(form);
    firstVisitSeams.editing = () => true;
    const { support, started } = stubSupportController("/vault/list");
    mount(support);
    settle();
    return started;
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
    const { started } = visit();
    expect(started).toHaveLength(0);
    expect(offered()).not.toBeNull();
  });

  it("honours a chosen auto even in a driven browser", () => {
    firstVisitSeams.driven = () => true;
    setGuidanceMode("auto");
    expect(visit().started).toHaveLength(1);
  });

  it("stays quiet when a person chose to be asked first", () => {
    setGuidanceMode("off");
    const { started } = visit();
    expect(started).toHaveLength(0);
    expect(offered()).toBeNull();
  });
});
