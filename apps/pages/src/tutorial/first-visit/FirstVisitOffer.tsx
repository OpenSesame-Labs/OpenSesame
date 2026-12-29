/**
 * First-visit help (ADR 0221). Each new screen starts its walkthrough
 * unless the person prefers an offer or asks to start tours manually.
 * Answers live in sealed device preferences. An active tutorial owns every
 * route it visits, even between visible steps.
 */

import {
  anyDirtyEdit,
  hasDraftSaver,
} from "@opensesame/app-core/lib/dirty-edit.js";
import {
  type GuidanceMode,
  type GuidanceRecord,
  loadGuidance,
  noteScreenAnswered,
  rememberTourAnswered,
  screenAnsweredThisSession,
} from "@opensesame/app-core/lib/guidance.js";
import {
  sessionTutorialsPaused,
  subscribeSessionTutorialsPaused,
  tutorialsMaySpeak,
} from "@opensesame/app-core/lib/tutorial-queue.js";
import { recoveryQuestionOpen } from "@opensesame/app-core/lib/vault/pending-import.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { FIRST_ACCOUNT_EDITOR_GUIDE } from "@opensesame/app-core/tutorial/registry/first-vault-guide.js";
import { firstVisitTour } from "@opensesame/app-core/tutorial/registry/first-visit.js";
import { guideRouteWithin } from "@opensesame/app-core/tutorial/registry/routes.js";
import {
  isMountedGuideTarget,
  subscribeToGuideTargets,
} from "@opensesame/app-core/tutorial/registry/targets.js";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useGuidance } from "../../lib/use-guidance.js";
import { gateIsPresent, subscribeGatePresence } from "../gate-presence.js";
import { guideSnapshotActive } from "../guide-snapshot-active.js";
import { useSupport } from "../session.js";
import { useTutorialGate } from "../ui/use-tutorial-gate.js";
import {
  FirstVisitInlineOffer,
  type InlineOffer,
} from "./FirstVisitInlineOffer.js";

export const firstVisitSeams = {
  /**
   * How long a screen has to stand before it speaks: long enough for a
   * redirect to settle and for a person passing through not to be stopped.
   */
  delayMs: 900,
  /** How often a waiting offer looks again for the sheet to have closed. */
  retryMs: 1000,
  /**
   * A sheet or dialog owns the screen, or a step marked `data-holds-tour`
   * does (joining a live session): an offer waits for it to go, since one
   * drawn above it moves the control being pressed.
   */
  modalOpen: (): boolean =>
    document.querySelector(
      '[aria-modal="true"], dialog[open], [data-holds-tour]',
    ) !== null,
  /**
   * An editor is open, or something on the page is unsaved. A tour navigates
   * as it goes, and navigating away from an editor discards the draft, so a
   * screen does not speak until the edit is saved or closed.
   */
  editing: (): boolean =>
    hasDraftSaver() || anyDirtyEdit() || recoveryQuestionOpen(),
  /**
   * A script is driving this browser (WebDriver). Nobody is meeting the
   * screen for the first time, and a tour that starts itself dims the page
   * the script is about to press, so the default there is the offer, which
   * blocks nothing. A mode somebody chose is honoured either way (ADR 0221).
   */
  driven: (): boolean => navigator.webdriver === true,
  /**
   * No vault is open here. Whoever is at the gate came to make one or to open
   * theirs, and a tour over that form takes the words they are typing
   * (ADR 0232). The help key still has every walkthrough.
   */
  outside: (): boolean => vaultStore.getSnapshot().status !== "unlocked",
  /** The page itself already offers this tour, in its own words. */
  offeredInPage: (goal: string): boolean =>
    document.querySelector(`[data-offers-tour="${goal}"]`) !== null,
  /** The library's own gate: what is drawn, what holds, what is installed. */
  useGate: useTutorialGate,
};

/**
 * A driven browser gets an offer unless the person explicitly chose auto.
 */
export function effectiveMode(guidance: GuidanceRecord): GuidanceMode {
  if (guidance.mode !== "auto") return guidance.mode;
  return !guidance.chosen && firstVisitSeams.driven() ? "offer" : "auto";
}

const githubSetupReady = () =>
  isMountedGuideTarget("connections.github.method");

/** The page is not ready for this tour, or already offers it itself. */
function keepsQuiet(goal: string, mode: string, githubReady: boolean): boolean {
  if (goal === "connection.github.setup" && !githubReady) return true;
  return mode !== "auto" && firstVisitSeams.offeredInPage(goal);
}

const NAVIGATE = /^\s*navigate\s+"([^"]+)"/gm;

/**
 * The screens a tour may be standing on by the time its first card is drawn:
 * the one it was started from, and every one it navigates to itself. A tour
 * found anywhere else was overtaken by the person, not by its own steps.
 */
export function tourScreens(start: string, guide: string): readonly string[] {
  return [start, ...[...guide.matchAll(NAVIGATE)].flatMap((m) => m[1] ?? [])];
}

type Asked = Readonly<{
  route: string;
  goal: string;
  screens: readonly string[];
}>;

/** The sentence under the tour's name. */
export function offerBody(steps: number): string {
  return steps === 1 ? "1 step" : `${steps} steps`;
}

function offerHost(gateScreen: boolean): HTMLElement | null {
  if (gateScreen)
    return (
      document.querySelector<HTMLElement>(
        '.gate-offer-frame__body [data-first-visit-offer]:not([data-first-visit-offer="shell"]):not([data-first-visit-offer="gate"])',
      ) ??
      document.querySelector<HTMLElement>('[data-first-visit-offer="gate"]')
    );
  return (
    document.querySelector<HTMLElement>(
      '[data-first-visit-offer]:not([data-first-visit-offer="shell"]):not([data-first-visit-offer="gate"])',
    ) ?? document.querySelector<HTMLElement>('[data-first-visit-offer="shell"]')
  );
}

function usePendingFirstVisit(
  route: string,
  mode: string,
  running: string | null,
  support: ReturnType<typeof useSupport>["support"],
) {
  // A tour this component asked for that has not appeared yet. The engine is
  // fetched on first use, so on a cold load the person can have moved on by
  // the time it arrives; the answer is recorded, or the tour stopped, when
  // it does (below), never at the moment it was asked for.
  const asked = useRef<Asked | null>(null);
  useEffect(() => {
    return subscribeSessionTutorialsPaused(() => {
      if (!sessionTutorialsPaused()) return;
      const pending = asked.current;
      if (pending === null) return;
      // A guide already on screen for another goal is not this row's to stop.
      // The marker stays until this row's own tour appears, so a pause in
      // between must not cancel whatever else is running.
      if (running !== null && running !== pending.goal) return;
      // The engine may still be loading. stopGuide is a no-op until a guide
      // exists, and clearing the marker here lets that startGuide run with
      // nothing left to cancel it. The effect below stops the tour once it
      // appears, because this session is paused.
      support.stopGuide("superseded");
    });
  }, [support, running]);

  useEffect(() => {
    const pending = asked.current;
    if (pending === null || running !== pending.goal) return;
    asked.current = null;
    const onItsScreens = pending.screens.some((screen) =>
      guideRouteWithin(route, screen),
    );
    if (!onItsScreens || mode !== "auto" || sessionTutorialsPaused()) {
      // It was started for a screen the person has left, tours were switched
      // off, or this session was paused while the engine was loading.
      support.stopGuide("superseded");
      return;
    }
    noteScreenAnswered(pending.route);
    rememberTourAnswered(pending.goal);
  }, [running, route, mode, support]);
  return asked;
}

type Placement = {
  route: string;
  idle: boolean;
  mode: string;
  answered: ReadonlySet<string>;
  gate: ReturnType<typeof firstVisitSeams.useGate>;
  gateScreen: boolean;
  gatePresent: boolean;
  support: ReturnType<typeof useSupport>["support"];
  asked: { current: Asked | null };
  githubReady: boolean;
  paused: boolean;
};

function useFirstVisitPlacement({
  route,
  idle,
  mode,
  answered,
  gate,
  gateScreen,
  gatePresent,
  support,
  asked,
  githubReady,
  paused,
}: Placement) {
  const [inline, setInline] = useState<InlineOffer | null>(null);
  useEffect(() => {
    if (!tutorialsMaySpeak(mode, paused)) {
      setInline(null);
      return;
    }
    if (!idle || (!gateScreen && gatePresent)) return;
    let timer: ReturnType<typeof setTimeout>;
    const occupied = () => {
      const current = support.view();
      return (
        current.route !== route ||
        current.open ||
        current.guideReserved ||
        guideSnapshotActive(current.guide)
      );
    };
    const speak = () => {
      // The timer can fire before React has committed an updated snapshot.
      if (occupied()) return;
      // A fast click can open the account before the first tour starts.
      // Only the navigation-free editor steps may run in that case.
      const editor =
        mode === "auto" && route === "/vault/list"
          ? document.querySelector('form[data-fresh-account="true"]')
          : null;
      const blocked = () =>
        firstVisitSeams.modalOpen() ||
        (editor
          ? !editor.isConnected ||
            editor.getAttribute("data-fresh-account") !== "true" ||
            anyDirtyEdit() ||
            recoveryQuestionOpen()
          : firstVisitSeams.editing());
      if (blocked()) {
        timer = setTimeout(speak, firstVisitSeams.retryMs);
        return;
      }
      if (gateScreen && firstVisitSeams.outside()) return;
      if (screenAnsweredThisSession(route)) return;
      const tour = firstVisitTour(route, answered, gate);
      if (tour === null) return;
      const { goal, steps } = tour;
      if (keepsQuiet(goal.id, mode, githubReady)) return;
      const answer = () => {
        noteScreenAnswered(route);
        rememberTourAnswered(goal.id);
      };
      const start = () => {
        answer();
        void support.startGuide(goal.guide, "authored");
      };
      if (mode === "auto") {
        if (asked.current !== null) return;
        if (editor && goal.id !== "vault.item.first") return;
        const source = editor ? FIRST_ACCOUNT_EDITOR_GUIDE : goal.guide;
        const screens = tourScreens(route, source);
        const pending: Asked = { route, goal: goal.id, screens };
        asked.current = pending;
        const stillWanted = () =>
          support.view().route === route &&
          !support.view().open &&
          effectiveMode(loadGuidance()) === "auto" &&
          !sessionTutorialsPaused() &&
          !blocked() &&
          (gateScreen || !gateIsPresent());
        void support.startGuide(source, "authored", stillWanted).finally(() => {
          // Ended, or never began: nothing is owed to it any more.
          if (asked.current === pending) asked.current = null;
        });
        return;
      }
      const host = offerHost(gateScreen);
      if (
        !host ||
        (goal.id === "connection.github.setup" &&
          host.dataset.firstVisitOffer === "shell")
      ) {
        timer = setTimeout(speak, firstVisitSeams.retryMs);
        return;
      }
      setInline({
        host,
        route,
        title: goal.title,
        steps,
        start,
        dismiss: answer,
      });
    };
    timer = setTimeout(speak, firstVisitSeams.delayMs);
    return () => {
      clearTimeout(timer);
      // The screen it spoke about is gone, or a tour has begun.
      setInline((current) => (current?.route === route ? null : current));
    };
  }, [
    route,
    idle,
    mode,
    answered,
    gate,
    gateScreen,
    gatePresent,
    support,
    asked,
    githubReady,
    paused,
  ]);
  return { inline, close: () => setInline(null) };
}

export function FirstVisitOffer({
  gateScreen = false,
}: {
  gateScreen?: boolean;
}) {
  const { view, support } = useSupport();
  const gate = firstVisitSeams.useGate();
  const guidance = useGuidance();
  const { route } = view;
  const githubReady = useSyncExternalStore(
    subscribeToGuideTargets,
    githubSetupReady,
    () => false,
  );
  const gatePresent = useSyncExternalStore(
    subscribeGatePresence,
    gateIsPresent,
    () => false,
  );
  const paused = useSyncExternalStore(
    subscribeSessionTutorialsPaused,
    sessionTutorialsPaused,
    () => false,
  );
  const active = guideSnapshotActive(view.guide);
  const idle = !view.open && !view.guideReserved && !active;
  const answered = useMemo(() => new Set(guidance.tours), [guidance.tours]);
  const mode = effectiveMode(guidance);
  const running = view.guide?.tour != null ? (view.guide?.goal ?? null) : null;
  const asked = usePendingFirstVisit(route, mode, running, support);

  useEffect(() => {
    // A pending auto-start can be overtaken by the editor. Only a real
    // guide or another caller's reservation owns the destination.
    if (active || (view.guideReserved && !asked.current))
      noteScreenAnswered(route);
  }, [active, view.guideReserved, route, asked]);

  const { inline, close } = useFirstVisitPlacement({
    route,
    idle,
    mode,
    answered,
    gate,
    gateScreen,
    gatePresent,
    support,
    asked,
    githubReady,
    paused,
  });

  return inline &&
    inline.route === route &&
    idle &&
    (gateScreen || !gatePresent) ? (
    <FirstVisitInlineOffer
      offer={inline}
      body={offerBody(inline.steps)}
      onClose={close}
    />
  ) : null;
}
