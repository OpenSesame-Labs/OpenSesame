/** @vitest-environment jsdom */
import {
  forgetGuidanceAnswers,
  forgetSessionAnswers,
  loadGuidance,
  setGuidanceMode,
} from "@opensesame/app-core/lib/guidance.js";
import { listNotices } from "@opensesame/app-core/lib/notices.js";
import {
  listQueuedTutorials,
  sessionTutorialsPaused,
  setSessionTutorialsPaused,
} from "@opensesame/app-core/lib/tutorial-queue.js";
import { act, cleanup, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { firstVisitSeams, offerBody, tourScreens } from "./FirstVisitOffer.js";
import {
  choose,
  controller,
  mount,
  offered,
  seat,
  settle,
  setupOffers,
  touring,
  visit,
} from "./FirstVisitOffer.test-support.js";

setupOffers();
const danger = "/settings/danger";
const security = "/settings/security";
const retry = () => settle(firstVisitSeams.retryMs);
const wait = () =>
  act(() => {
    vi.advanceTimersByTime(firstVisitSeams.retryMs * 3);
  });
const label = () => offered()?.getAttribute("aria-label");
const dangerLabel = "Tour Settings: Danger walkthrough";

describe("the first-visit offer", () => {
  it("offers the screen's tour once it has stood a moment", () => {
    mount(controller().support);
    expect(offered()).toBeNull();
    settle();
    expect(offered()).not.toBeNull();
    expect(label()).toBe(dangerLabel);
    expect(offered()?.textContent).not.toContain("Replay anytime in Support");
    expect(
      within(seat).getByRole("button", { name: "Start tutorial" }),
    ).toBeTruthy();
  });

  it("does not repeat an offer the page already makes", () => {
    const page = document.createElement("div");
    page.dataset.offersTour = "settings.danger.review";
    document.body.append(page);
    visit();
    page.remove();
    expect(offered()).toBeNull();
  });

  it("starts the tour and remembers the answer", () => {
    const { started } = visit();
    choose("Start tutorial");
    expect(started).toHaveLength(1);
    expect(started[0]?.origin).toBe("authored");
    expect(started[0]?.source).toContain('goal "settings.danger.review"');
    expect(loadGuidance().tours).toEqual(["settings.danger.review"]);
  });

  it("remembers a declined tour and does not offer it again", () => {
    const view = visit();
    choose("Not now");
    expect(loadGuidance().tours).toEqual(["settings.danger.review"]);
    view.unmount();
    forgetSessionAnswers();
    visit();
    expect(offered()).toBeNull();
  });

  it("speaks once for a screen, however many tours it has", () => {
    // Settings › Security has several tours of its own.
    const first = visit(security);
    expect(label()).toBe("Security settings walkthrough");
    choose("Not now");
    first.unmount();
    // The same session: the screen has had its answer.
    const again = visit(security);
    expect(offered()).toBeNull();
    again.unmount();
    // A later session: the rest are in the library, not in the way.
    forgetSessionAnswers();
    visit(security);
    expect(offered()).toBeNull();
  });

  it("offers again in the same session once the answers are forgotten", () => {
    const first = visit();
    choose("Not now");
    first.unmount();
    // Settings › Guided tours › Offer again: no reload should be needed.
    forgetGuidanceAnswers();
    visit();
    expect(label()).toBe(dangerLabel);
  });

  it("takes the card back when the person moves on", () => {
    const { set } = visit();
    set({ route: "/settings/vaults" });
    expect(offered()).toBeNull();
    // Nothing was answered, so the tour is still owed to that screen.
    expect(loadGuidance().tours).toEqual([]);
  });

  it("says nothing while the Support sheet is open", () => {
    visit(danger, { open: true });
    expect(offered()).toBeNull();
  });

  it("waits for a sheet that owns the screen, then speaks", () => {
    let sheet = true;
    firstVisitSeams.modalOpen = () => sheet;
    visit();
    expect(offered()).toBeNull();
    // Closing the sheet changes nothing the offer depends on; it looks again.
    sheet = false;
    retry();
    expect(label()).toBe(dangerLabel);
  });

  it("never starts a tour over an open editor, and speaks once it closes", () => {
    setGuidanceMode("auto");
    let editing = true;
    firstVisitSeams.editing = () => editing;
    const { started } = visit();
    wait();
    // A tour navigates as it goes; that would discard the unsaved draft.
    expect(started).toHaveLength(0);
    editing = false;
    retry();
    expect(started).toHaveLength(1);
  });

  it("stops waiting when the person moves on", () => {
    firstVisitSeams.modalOpen = () => true;
    const { set } = visit();
    set({ open: true });
    firstVisitSeams.modalOpen = () => false;
    wait();
    expect(offered()).toBeNull();
  });

  it("does nothing when guidance is off", () => {
    setGuidanceMode("off");
    const { started } = visit();
    expect(offered()).toBeNull();
    expect(started).toHaveLength(0);
  });

  it.each(["running", "waiting", "paused"] as const)(
    "leaves a destination alone between %s tour steps and after exit",
    (status) => {
      setGuidanceMode("auto");
      const { set, started, support } = controller();
      mount(support);
      const guide = { ...touring("vault.lock"), status, tour: null };
      act(() => set({ guide, route: security }));
      settle();
      expect(started).toHaveLength(0);
      act(() => set({ guide: null }));
      settle();
      expect(started).toHaveLength(0);
      act(() => set({ route: "/settings/vaults" }));
      settle();
      expect(started).toHaveLength(1);
    },
  );

  it("records an automatic tour as answered once it is on screen", () => {
    setGuidanceMode("auto");
    const { started, set, stops } = visit();
    expect(offered()).toBeNull();
    expect(started).toHaveLength(1);
    // Asked for, not yet shown: the engine is still on its way.
    expect(loadGuidance().tours).toEqual([]);
    set({ guide: touring("settings.danger.review") });
    expect(loadGuidance().tours).toEqual(["settings.danger.review"]);
    expect(stops.count).toBe(0);
  });

  it("stops an automatic tour that arrives after the person moved on", () => {
    setGuidanceMode("auto");
    const { started, set, stops } = visit();
    expect(started).toHaveLength(1);
    // A cold load: the person leaves before the engine has the tour ready.
    set({ route: "/nowhere" });
    set({ guide: touring("settings.danger.review") });
    expect(stops.count).toBe(1);
    expect(stops.reason).toBe("superseded");
    // It was never seen, so it is still owed to its own screen.
    expect(loadGuidance().tours).toEqual([]);
  });

  it("keeps a tour whose own first step navigates elsewhere", () => {
    // `vault.item-types.install` is offered on Settings › Item types and
    // begins by navigating to the Settings root.
    setGuidanceMode("auto");
    const stub = visit("/settings/item-types");
    const [asked] = stub.started;
    expect(asked?.source).toContain('navigate "/settings"');
    const goal = /goal "([^"]+)"/.exec(asked?.source ?? "")?.[1] ?? "";
    expect(goal).toBe("vault.item-types.install");
    stub.set({ route: "/settings" });
    stub.set({ guide: touring(goal) });
    expect(stub.stops.count).toBe(0);
    expect(loadGuidance().tours).toEqual([goal]);
  });

  it("names the screens a tour stands on", () => {
    expect(
      tourScreens(
        "/connections/git",
        'guide/1\nnavigate "/settings/integrations"\nsay "x"\nnavigate "/vault"',
      ),
    ).toEqual(["/connections/git", "/settings/integrations", "/vault"]);
  });

  it("leaves alone a tour the person started some other way", () => {
    setGuidanceMode("auto");
    const { set, stops } = visit();
    set({ route: "/nowhere" });
    set({ guide: touring("vault.lock") });
    expect(stops.count).toBe(0);
  });

  it("counts steps in plain words", () => {
    expect(offerBody(1)).toBe("1 step");
    expect(offerBody(6)).toBe("6 steps");
  });
});

describe("declining a first-visit offer", () => {
  const visitDanger = () => visit(danger, {}, "stack");
  const pause = (paused: boolean) =>
    act(() => setSessionTutorialsPaused(paused));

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
    const first = visitDanger();
    choose("Turn off tips");
    expect(loadGuidance()).toMatchObject({ mode: "off", chosen: true });
    expect(listQueuedTutorials()).toEqual([]);
    expect(listNotices()).toEqual([]);
    first.unmount();
    forgetSessionAnswers();
    const again = visit(security, {}, "stack");
    expect(offered()).toBeNull();
    expect(again.started).toHaveLength(0);
  });

  it("never shows a card during a cold resume onto another page", () => {
    const { set } = visit(danger, { guideReserved: true }, "stack");
    expect(offered()).toBeNull();
    set({ route: security });
    settle();
    expect(offered()).toBeNull();
    set({ guideReserved: false });
    settle();
    expect(offered()).toBeNull();
  });

  it("pause-all does not supersede a tour this row never asked for", () => {
    const { support, stops } = controller();
    mount(support, "stack");
    setSessionTutorialsPaused(true);
    expect(stops.count).toBe(0);
  });

  it("does not supersede an accepted tour when the route changes and the session pauses", () => {
    setGuidanceMode("auto");
    const { set, stops } = visitDanger();
    set({ guide: touring("settings.danger.review") });
    const accepted = stops.count;
    set({ route: "/settings" });
    pause(true);
    expect(stops.count).toBe(accepted);
  });

  it("does not stop a running tour this row did not ask for when the session pauses", () => {
    setGuidanceMode("auto");
    const { set, stops } = visitDanger();
    set({ guide: touring("vault.lock") });
    const beforePause = stops.count;
    pause(true);
    expect(stops.count).toBe(beforePause);
  });

  it("pause-all still stops an automatic tour that starts after the engine loads", () => {
    setGuidanceMode("auto");
    const { started, set, stops } = visitDanger();
    expect(started).toHaveLength(1);
    expect(loadGuidance().tours).toEqual([]);
    pause(true);
    const stopsWhileLoading = stops.count;
    set({ guide: touring("settings.danger.review") });
    expect(stops.count).toBeGreaterThan(stopsWhileLoading);
    expect(stops.reason).toBe("superseded");
    expect(loadGuidance().tours).toEqual([]);
  });

  it("clears an offer already on screen when tutorials may not speak", () => {
    visitDanger();
    expect(within(seat).getByRole("complementary")).toBeTruthy();
    pause(true);
    expect(offered()).toBeNull();
    pause(false);
    settle();
    expect(within(seat).getByRole("complementary")).toBeTruthy();
    act(() => setGuidanceMode("off"));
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
