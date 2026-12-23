/**
 * Leaving a tour on purpose saves it quietly for later.
 * A stop the product takes itself (a screen changed, a lock) does not.
 */

import { rememberTourAnswered } from "@opensesame/app-core/lib/guidance.js";
import { noteTutorialDeclined } from "@opensesame/app-core/lib/tutorial-queue-present.js";
import { guideGoal } from "@opensesame/app-core/tutorial/registry/goals.js";
import { resolveGuideTargetElement } from "@opensesame/app-core/tutorial/registry/targets.js";
import type { GuideTourView } from "@opensesame/guide-runtime";
import { useEffect, useRef } from "react";
import type { SupportController } from "./session.js";

export function queueTourExit(goalId: string): void {
  const goal = guideGoal(goalId);
  if (goal === null) return;
  rememberTourAnswered(goal.id);
  noteTutorialDeclined(goal.id, goal.title);
}

/** What a person presses to do something, as against reading or scrolling. */
const CONTROL =
  "a[href], button, input, select, textarea, summary, [role=treeitem], [role=tab], [role=menuitem], [role=switch]";

/** The tour's card, and the Support key and sheet that can start one. */
const TOUR_OWN = '.coach, .support-launch, [aria-label="Support"]';

/** A press leads to a change of screen within this long, or it did not cause it. */
const LEADS_MS = 1500;

/** Every control the tour points at, in any of its steps. */
function tourTargets(goalId: string, now: string | null): readonly string[] {
  const guide = guideGoal(goalId)?.guide ?? "";
  const named = [...guide.matchAll(/^\s*(?:focus|wait target) "([^"]+)"/gm)];
  return [...named.flatMap((match) => match[1] ?? []), ...(now ? [now] : [])];
}

/**
 * Screens in front of the vault. Leaving one is getting through it, which is
 * what its tour is for: the new vault's tour goes on from there into the shell.
 */
const GATES = new Set(["unlock", "setup", "broker", "federation"]);

/** The part of the app a route is in: `/vault/item` and `/vault` are one. */
const sectionOf = (route: string): string => route.split("/")[1] ?? "";

/** The tour takes the person there itself, or is waiting for them to arrive. */
function tourGoesTo(goalId: string | null, section: string): boolean {
  const guide = guideGoal(goalId ?? "")?.guide ?? "";
  const routes = guide.matchAll(/^\s*(?:navigate|wait route) "([^"]+)"/gm);
  return [...routes].some((match) => sectionOf(match[1] ?? "") === section);
}

/**
 * A tour gives way to the person (ADR 0221 §3). Somebody who opens another
 * section, or goes straight to a control the tour does not point at while its
 * opening words are up, has their own business there: the tour leaves, saved in
 * the tray, instead of following them with a card about a screen they left.
 *
 * What the tour asks for never ends it: a press on its card, on any control
 * it points at, or a screen it opens itself or waits for.
 */
export function useStepAside(
  support: SupportController,
  goalId: string | null,
  tour: GuideTourView,
  route: string,
): void {
  const live = useRef({ goalId, tour });
  live.current = { goalId, tour };
  const wandered = useRef(Number.NEGATIVE_INFINITY);
  const section = useRef(sectionOf(route));

  useEffect(() => {
    const own = (event: Event): boolean => {
      const { target } = event;
      if (!(target instanceof Element) || target.closest(TOUR_OWN)) return true;
      const { goalId: goal, tour: step } = live.current;
      return tourTargets(goal ?? "", step.target).some((id) =>
        resolveGuideTargetElement(id)?.contains(target),
      );
    };
    const note = (event: Event): void => {
      // A letter typed with the card focused is the shell's shortcut, not the
      // card's: only the keys that press a control belong to it.
      const shortcut =
        event instanceof KeyboardEvent && !["Enter", " "].includes(event.key);
      wandered.current =
        !shortcut && own(event) ? Number.NEGATIVE_INFINITY : performance.now();
    };
    const onClick = (event: Event): void => {
      const { tour: step } = live.current;
      const opening = step.step === 1 && step.target === null;
      if (!opening || step.kind === "close" || own(event)) return;
      if (event.target instanceof Element && event.target.closest(CONTROL))
        support.stopGuide();
    };
    const onHistory = (): void => {
      wandered.current = performance.now();
    };
    window.addEventListener("pointerdown", note, true);
    window.addEventListener("keydown", note, true);
    window.addEventListener("click", onClick, true);
    window.addEventListener("popstate", onHistory, true);
    return () => {
      window.removeEventListener("pointerdown", note, true);
      window.removeEventListener("keydown", note, true);
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("popstate", onHistory, true);
    };
  }, [support]);

  useEffect(() => {
    const from = section.current;
    section.current = sectionOf(route);
    if (section.current === from || GATES.has(from)) return;
    if (tourGoesTo(live.current.goalId, section.current)) return;
    if (performance.now() - wandered.current < LEADS_MS) support.stopGuide();
  }, [support, route]);
}
