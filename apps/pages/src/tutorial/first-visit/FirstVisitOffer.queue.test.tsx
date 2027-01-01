/** @vitest-environment jsdom */
import {
  forgetSessionAnswers,
  loadGuidance,
  rememberTourAnswered,
  screenAnsweredThisSession,
  setGuidanceMode,
} from "@opensesame/app-core/lib/guidance.js";
import { listNotices } from "@opensesame/app-core/lib/notices.js";
import {
  listQueuedTutorials,
  sessionTutorialsPaused,
  setSessionTutorialsPaused,
} from "@opensesame/app-core/lib/tutorial-queue.js";
import { mountGuideTarget } from "@opensesame/app-core/tutorial/registry/targets.js";
import { act, cleanup, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { registerLegacyShell } from "../../components/legacy-sections.test-support.js";
import type { SupportController } from "../session.js";
import { stubSupportController } from "../support-controller.test-support.js";
import { firstVisitSeams } from "./FirstVisitOffer.js";
import {
  choose,
  mount as mountOffer,
  offered,
  seat,
  settle,
  setupOffers,
  store,
  touring,
  visit,
} from "./FirstVisitOffer.test-support.js";

setupOffers();
const mount = (support: SupportController) => mountOffer(support, true);

const visitDanger = () => visit("/settings/danger", {}, true);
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

describe("declining a first-visit offer", () => {
  it("declines just this story without sending a notification", () => {
    const { started } = visitDanger();
    choose("Not now");
    expect(listNotices()).toEqual([]);
    expect(listQueuedTutorials()).toEqual([]);
    expect(loadGuidance().tours).toEqual(["settings.danger.review"]);
    expect(sessionTutorialsPaused()).toBe(false);
    expect(started).toHaveLength(0);
  });

  it("turns tips off for all screens and remembers the preference", () => {
    const first = mount(stubSupportController("/settings/danger").support);
    settle();
    choose("Turn off tips");
    expect(loadGuidance()).toMatchObject({ mode: "off", chosen: true });
    expect(listQueuedTutorials()).toEqual([]);
    expect(listNotices()).toEqual([]);
    first.unmount();
    forgetSessionAnswers();
    const again = stubSupportController("/settings/security");
    mount(again.support);
    settle();
    expect(offered()).toBeNull();
    expect(again.started).toHaveLength(0);
  });

  it("never shows a card during a cold resume onto another page", () => {
    const { support, set } = stubSupportController("/settings/danger", {
      guideReserved: true,
    });
    mount(support);
    settle();
    expect(offered()).toBeNull();
    act(() => set({ route: "/settings/security" }));
    settle();
    expect(offered()).toBeNull();
    act(() => set({ guideReserved: false }));
    settle();
    expect(offered()).toBeNull();
  });

  it("pause-all does not supersede a tour this row never asked for", () => {
    const { support, stops } = stubSupportController("/settings/danger");
    mount(support);
    setSessionTutorialsPaused(true);
    expect(stops.count).toBe(0);
  });

  it("does not supersede an accepted tour when the route changes and the session pauses", () => {
    setGuidanceMode("auto");
    const { set, stops } = visitDanger();
    set({ guide: touring("settings.danger.review") });
    const accepted = stops.count;
    set({ route: "/settings" });
    act(() => setSessionTutorialsPaused(true));
    expect(stops.count).toBe(accepted);
  });

  it("does not stop a running tour this row did not ask for when the session pauses", () => {
    setGuidanceMode("auto");
    const { set, stops } = visitDanger();
    set({ guide: touring("vault.lock") });
    const beforePause = stops.count;
    act(() => setSessionTutorialsPaused(true));
    expect(stops.count).toBe(beforePause);
  });

  it("pause-all still stops an automatic tour that starts after the engine loads", () => {
    setGuidanceMode("auto");
    const { started, set, stops } = visitDanger();
    expect(started).toHaveLength(1);
    expect(loadGuidance().tours).toEqual([]);
    act(() => setSessionTutorialsPaused(true));
    const stopsWhileLoading = stops.count;
    set({ guide: touring("settings.danger.review") });
    expect(stops.count).toBeGreaterThan(stopsWhileLoading);
    expect(stops.reason).toBe("superseded");
    expect(loadGuidance().tours).toEqual([]);
  });

  it("clears an offer already on screen when tutorials may not speak", () => {
    visitDanger();
    expect(within(seat).getByRole("complementary")).toBeTruthy();
    act(() => setSessionTutorialsPaused(true));
    expect(offered()).toBeNull();
    act(() => {
      setSessionTutorialsPaused(false);
    });
    settle();
    expect(within(seat).getByRole("complementary")).toBeTruthy();
    act(() => {
      setGuidanceMode("off");
    });
    expect(offered()).toBeNull();
  });

  it("says nothing while this session is paused or guidance is off", () => {
    setSessionTutorialsPaused(true);
    setGuidanceMode("auto");
    const paused = visitDanger();
    expect(offered()).toBeNull();
    expect(paused.started).toHaveLength(0);
    cleanup();
    setSessionTutorialsPaused(false);
    setGuidanceMode("off");
    const off = visitDanger();
    expect(off.started).toHaveLength(0);
    expect(listQueuedTutorials()).toEqual([]);
  });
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
