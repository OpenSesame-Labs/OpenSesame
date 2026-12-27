/** @vitest-environment jsdom */

/**
 * Two questions with a checked-in answer, asked of a model.
 *
 * "Is this thing healthy?" is answered by Vault health. Connections live in
 * Settings. "Where do I lock?" has one answer, and the interesting part
 * is what the walkthrough does *not* do with it: a guide points, and a person
 * decides. Nothing in this system may press a control on somebody's behalf,
 * least of all the one that drops their keys.
 */

import {
  forgetSessionAnswers,
  screenAnsweredThisSession,
} from "@opensesame/app-core/lib/guidance.js";
import { guideGoal } from "@opensesame/app-core/tutorial/registry/goals.js";
import { resolveGuideTargetElement } from "@opensesame/app-core/tutorial/registry/targets.js";
import { fakeAgentAnswering } from "@opensesame/support-agent";
import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  TOURING,
  askSupport,
  countClicks,
  finishTutorial,
  nextStep,
  openSupport,
  renderJourney,
  reopenSupport,
  resetJourney,
  stepOf,
  tutorialCard,
} from "./harness.jsx";

/** The authored program, compiled by the same pipeline model output goes through. */
function authored(id: string): string {
  const goal = guideGoal(id);
  if (!goal) throw new Error(`no authored goal ${id}`);
  return goal.guide;
}

describe("asking whether OpenSesame is healthy", { timeout: 20_000 }, () => {
  afterEach(() => {
    resetJourney();
    forgetSessionAnswers();
  });

  it("walks to the report on the items", async () => {
    const journey = renderJourney(fakeAgentAnswering("Unused."));
    const { user } = journey;

    // A checked-in walkthrough is started from the library: it names a control
    // on the screen it is about to navigate to, which a model's route-scoped
    // vocabulary cannot contain.
    const sheet = await openSupport(user);
    await user.click(within(sheet).getByRole("tab", { name: "Tutorials" }));
    const row = sheet.querySelector<HTMLElement>(
      '[data-tutorial="host.health.check"]',
    );
    if (!row) throw new Error("the library does not offer the health tour");
    await user.click(row);

    // The tutorial opens on its first sentence and goes nowhere until the
    // person says so: nothing is highlighted, nothing has navigated.
    await tutorialCard();
    expect(await stepOf()).toMatch(/^Step 1 of \d+$/);
    expect(journey.focused()).toEqual([]);
    expect(journey.navigations()).toEqual([]);

    await nextStep(user);
    // The step after it takes the person to the report itself.
    await waitFor(() =>
      expect(journey.navigations()).toEqual(["/vault/health"]),
    );
    // The guide records the navigation before React has rendered the route it
    // asked for, so this waits for the screen rather than the request. The
    // default 1s budget is the whole of the gap on an idle machine and not
    // enough on a loaded CI runner, where this went red while every other
    // step passed; the test's own budget is 20s and this is part of it.
    expect(
      await screen.findByRole(
        "heading",
        { name: "Password health" },
        { timeout: 10_000 },
      ),
    ).toBeTruthy();

    // The next sentence points at the health summary on that screen.
    await waitFor(async () =>
      expect(resolveGuideTargetElement("vault.health.summary")).not.toBeNull(),
    );
    await nextStep(user);

    // The closing card describes the next action, and Done finishes it.
    expect(await stepOf()).toBe("Complete");
    expect(
      within(await tutorialCard()).getByText(
        "Change a weak or reused password on the website first. Then update the saved password in your vault.",
      ),
    ).toBeTruthy();
    await finishTutorial(user);
    await waitFor(() => expect(journey.outcomes()).toHaveLength(1));
    expect(journey.outcomes()[0]).toEqual({
      kind: "completed",
      goal: "host.health.check",
    });
    await waitFor(() =>
      expect(screenAnsweredThisSession("/vault/health")).toBe(true),
    );
    // It ended, so it took its overlay with it: the last thing drawn is the clear.
    expect(journey.drawn().at(-1)?.kind).toBe("clear");

    await openSupport(user);
    expect(
      await screen.findByText(
        "Change a weak or reused password on the website first. Then update the saved password in your vault.",
      ),
    ).toBeTruthy();
  }, 20_000);
});

describe("asking where the lock is", () => {
  afterEach(resetJourney);

  it("highlights the lock and leaves it alone", async () => {
    const journey = renderJourney(
      fakeAgentAnswering(
        "It sits beside your profile and vault switcher.",
        authored("vault.lock"),
      ),
    );
    const { user } = journey;

    await openSupport(user);
    await askSupport(user, "Where do I lock the vault?");

    // Step one is a sentence about what locking does; step two lights the lock.
    expect(await stepOf()).toBe("Step 1 of 2");
    expect(journey.focused()).toEqual([]);
    await nextStep(user);
    await waitFor(() => expect(journey.focused()).toEqual(["shell.lock"]));
    const lock = resolveGuideTargetElement("shell.lock");
    if (!lock) throw new Error("the guide pointed at nothing on screen");
    expect(lock.getAttribute("aria-label")).toBe("Lock vault");
    expect(lock.closest(".rail__prompt")).not.toBeNull();
    expect(lock.closest(".statusline")).toBeNull();
    const pressesOnTheLock = countClicks(lock);

    // The tutorial is parked on this step, which is waiting for the person
    // to press the lock themselves — and parked is where it stays. Nothing
    // synthesised a click, nothing reached the vault store, and the
    // conversation is still here, which it would not be if the lock had
    // fired, because locking drops the transcript with the keys.
    expect(await stepOf()).toBe("Step 2 of 2");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: TOURING })).toBeTruthy(),
    );
    expect(pressesOnTheLock()).toBe(0);
    expect(journey.lockPresses()).toBe(0);
    expect(journey.outcomes()).toEqual([]);
    expect(journey.engineDestroyed()).toBe(false);

    const panel = await reopenSupport(user);
    expect(
      within(panel).getByText(
        "It sits beside your profile and vault switcher.",
      ),
    ).toBeTruthy();
    // The tutorial's own card carries its progress, not the sheet.
    expect(
      within(panel).queryByRole("region", { name: "Walkthrough in progress" }),
    ).toBeNull();
    expect((await tutorialCard()).textContent).toContain("Lock the vault");
    // Reading about the lock did not lock anything either.
    expect(journey.lockPresses()).toBe(0);
    expect(pressesOnTheLock()).toBe(0);
  }, 20_000);
});
