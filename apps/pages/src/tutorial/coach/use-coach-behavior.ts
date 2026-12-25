import {
  isKnownGuidePredicate,
  readGuidePredicate,
} from "@opensesame/app-core/tutorial/registry/state.js";
import {
  resolveGuideTargetElement,
  subscribeToGuideTargets,
} from "@opensesame/app-core/tutorial/registry/targets.js";
import { isPointable } from "@opensesame/app-core/tutorial/registry/visible-target.js";
import type {
  GuideRuntimeSnapshot,
  GuideTourView,
} from "@opensesame/guide-runtime";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { contextMenuOpen, statusBubbleOpen } from "../../lib/keymap-targets.js";
import type { SupportController } from "../session.js";
import { COACH_EXIT_SELECTOR, FIRST_VAULT_SHELL_STEPS } from "./CoachParts.js";
import { focusGuideTextTarget } from "./guide-text-focus.js";
import { focusIsElsewhere, inView } from "./scroll-renderer.js";

/** How long a step change glides, matching `--coach-glide` in the stylesheet. */
const GLIDE_MS = 300;

/** Keep Back from returning to controls removed by an earlier action. */
export function canReturn(
  guide: GuideRuntimeSnapshot,
  tour: GuideTourView,
): boolean {
  if (!tour.canBack) return false;
  if (
    ["vault.item.find", "vault.item.accounts"].includes(guide.goal ?? "") &&
    [
      "vault.filter.favorites",
      "vault.filter.logins",
      "shell.command-bar",
    ].includes(tour.target ?? "") &&
    isKnownGuidePredicate("shell.narrow") &&
    readGuidePredicate("shell.narrow")
  )
    return false;
  if (guide.goal === "gate.front-door") {
    if (
      [
        "unlock.create-password",
        "unlock.create-confirm",
        "unlock.create",
      ].includes(tour.target ?? "")
    )
      return true;
    return (
      tour.count === FIRST_VAULT_SHELL_STEPS &&
      [
        "item.editor.username",
        "item.editor.password",
        "item.editor.save",
      ].includes(tour.target ?? "")
    );
  }
  if (guide.goal === "vault.item.first") {
    return ![
      "item.editor.name",
      "item.editor.username",
      "item.copy-generated",
    ].includes(tour.target ?? "");
  }
  return true;
}

/** The validation hint associated with a first-vault PIN field, if any. */
export function firstVaultPinFeedback(target: GuideTourView["target"]): string {
  if (
    target !== "unlock.seal-pin-entry" &&
    target !== "unlock.seal-pin-confirm"
  )
    return "";
  const node = resolveGuideTargetElement(target);
  const id = node?.getAttribute("aria-describedby");
  return id
    ? (node?.ownerDocument.getElementById(id)?.textContent?.trim() ?? "")
    : "";
}

/** A PIN step advances only when the unlock form says the field is ready. */
export function useFirstVaultPinStep(
  tour: GuideTourView,
  firstVault: boolean,
): GuideTourView {
  const target =
    firstVault &&
    (tour.target === "unlock.seal-pin-entry" ||
      tour.target === "unlock.seal-pin-confirm")
      ? tour.target
      : null;
  const subscribe = useCallback(
    (listener: () => void) => {
      if (target === null) return () => {};
      const observer = new MutationObserver(listener);
      const refresh = () => {
        observer.disconnect();
        const node = resolveGuideTargetElement(target);
        if (node)
          observer.observe(node.parentElement ?? node, {
            attributes: true,
            attributeFilter: ["data-guide-pin-ready", "aria-describedby"],
            childList: true,
            characterData: true,
            subtree: true,
          });
        listener();
      };
      const unsubscribe = subscribeToGuideTargets(refresh);
      refresh();
      return () => {
        unsubscribe();
        observer.disconnect();
      };
    },
    [target],
  );
  const snapshot = useCallback(() => {
    if (
      target === null ||
      resolveGuideTargetElement(target)?.getAttribute(
        "data-guide-pin-ready",
      ) === "true"
    )
      return null;
    return firstVaultPinFeedback(target);
  }, [target]);
  const blocked = useSyncExternalStore(subscribe, snapshot, () => null);
  return blocked !== null
    ? { ...tour, action: true, message: blocked || tour.message }
    : tour;
}

/**
 * A text step stays an action until its field publishes `data-guide-text-ready`.
 * Fields without the attribute are left alone.
 */
export function useGuideTextReadyStep(tour: GuideTourView): GuideTourView {
  const target = tour.target;
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!target) return () => {};
      const observer = new MutationObserver(listener);
      const refresh = () => {
        observer.disconnect();
        const node = resolveGuideTargetElement(target);
        // Arm as soon as the field is mounted. The ready flag is often set
        // on the next turn, and an observer that waits for the attribute
        // never hears it flip from false to true.
        if (node) {
          observer.observe(node, {
            attributes: true,
            attributeFilter: ["data-guide-text-ready"],
          });
        }
        listener();
      };
      const unsubscribe = subscribeToGuideTargets(refresh);
      refresh();
      return () => {
        unsubscribe();
        observer.disconnect();
      };
    },
    [target],
  );
  const blocked = useSyncExternalStore(
    subscribe,
    () => {
      if (!target) return false;
      const node = resolveGuideTargetElement(target);
      if (!node?.hasAttribute("data-guide-text-ready")) return false;
      return node.getAttribute("data-guide-text-ready") !== "true";
    },
    () => false,
  );
  return blocked ? { ...tour, action: true } : tour;
}

/** A text field's Escape is the field's own way out; anything else is ours. */
function editable(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLInputElement &&
        !["button", "checkbox", "radio", "submit"].includes(target.type)))
  );
}

/**
 * Whose Escape it is. The card always exits the tour; from anywhere else a
 * sheet, drawer, menu or status bubble that is open takes the key first, so
 * one press closes one thing and the topmost surface goes before the tour.
 */
function surfaceOwnsEscape(target: EventTarget | null): boolean {
  if (target instanceof Element && target.closest(".coach__card")) return false;
  return (
    contextMenuOpen() ||
    statusBubbleOpen() ||
    document.querySelector(".sheet, .drawer") !== null
  );
}

/**
 * Someone is typing in the page, outside the Support UI that starts a tour
 * (its panel, its launcher). A browser agent can start a tour with no gesture
 * at all; the card must not take the caret from a field it did not open from.
 */
function typingElsewhere(held: Element | null): boolean {
  return (
    held !== null &&
    editable(held) &&
    held.closest('[aria-label="Support"], .support-launch') === null
  );
}

/**
 * The aperture glides between steps, then tracks the control instantly: a
 * transition on every frame would make the lit box lag a scrolling pane.
 */
export function useGlide(stepKey: string): boolean {
  const [gliding, setGliding] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new step is the trigger.
  useEffect(() => {
    if (globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      return;
    }
    setGliding(true);
    const timer = setTimeout(() => setGliding(false), GLIDE_MS);
    return () => clearTimeout(timer);
  }, [stepKey]);
  return gliding;
}

/**
 * Focus belongs to the card when a tour opens and again when it closes — to
 * whatever held it before, never to the page body. In between it moves only
 * if it was already ours: a person typing in the lit control keeps their caret.
 * The card is `visibility: hidden` until it has been measured and placed, and
 * a hidden control cannot take focus, so the first move waits for the placing.
 */
export function useCoachFocus(
  placed: boolean,
  stepKey: string,
  card: RefObject<HTMLElement | null>,
  primary: RefObject<HTMLButtonElement | null>,
  actionOnly = false,
  requiredTarget: string | null = null,
): void {
  useEffect(() => {
    const before = document.activeElement;
    return () => {
      // The launcher or a panel control may have disappeared while the guide
      // ran. The body is also connected, but focusing it does not give the
      // keyboard a useful starting point. A still-mounted control can become
      // hidden or disabled as well, so check that it actually took focus.
      // Scroll to it only when the tour moved it out of sight: a list taller
      // than a phone would be pulled up over what stood above it.
      if (focusIsElsewhere()) return;
      if (
        before instanceof HTMLElement &&
        before !== document.body &&
        before !== document.documentElement &&
        isPointable(before)
      ) {
        before.focus({ preventScroll: inView(before) });
        if (document.activeElement === before) return;
      }
      resolveGuideTargetElement("shell.support")?.focus();
    };
  }, []);
  const arrived = useRef(false);
  // Whose hands were last on the page: the card's, or somewhere else. A step
  // that navigates makes the page move focus on arrival (the vault lands it on
  // its tree); that is the page, not the person, so the card takes it back
  // unless the person's last input went outside the card.
  const lastInputInCard = useRef(true);
  useEffect(() => {
    const note = (event: Event): void => {
      lastInputInCard.current =
        event.target instanceof Node &&
        (card.current?.contains(event.target) ?? false);
    };
    document.addEventListener("pointerdown", note, true);
    document.addEventListener("keydown", note, true);
    return () => {
      document.removeEventListener("pointerdown", note, true);
      document.removeEventListener("keydown", note, true);
    };
  }, [card]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new step, placing, or a change in available actions is the trigger.
  useEffect(() => {
    if (!placed) return;
    const held = document.activeElement;
    if (!arrived.current && typingElsewhere(held)) {
      // A start with no gesture in the Support UI: leave the caret where the
      // person is working, and do not claim it on a later step either.
      lastInputInCard.current = false;
    } else if (
      !arrived.current ||
      held === document.body ||
      card.current?.contains(held) ||
      lastInputInCard.current
    ) {
      if (!focusRequiredButton(requiredTarget)) {
        const focus =
          actionOnly || requiredTarget
            ? card.current?.querySelector<HTMLButtonElement>(
                COACH_EXIT_SELECTOR,
              )
            : primary.current;
        focus?.focus({ preventScroll: true });
      }
    }
    arrived.current = true;
  }, [stepKey, placed, actionOnly, requiredTarget]);
}

/**
 * Escape leaves the tour from anywhere except a text field or under an open
 * sheet. Capture phase, and the shell keymap stands down for it, so listener
 * order cannot decide: a tour that Escape cannot leave is a trap.
 */
export function useEscapeToExit(support: SupportController): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (event.isComposing || editable(event.target)) return;
      if (surfaceOwnsEscape(event.target)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      support.stopGuide();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [support]);
}

/**
 * Arrows step the tour only while the caret is in the card, so they never
 * take a key the page's own keymap (vim motions, the tree) is waiting for.
 */
export function cardKeys(
  support: SupportController,
  canBack: boolean,
  canNext = true,
): (event: ReactKeyboardEvent<HTMLElement>) => void {
  return (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "ArrowRight") {
      event.preventDefault();
      if (canNext) support.nextStep();
    } else if (event.key === "ArrowLeft" && canBack) {
      event.preventDefault();
      support.backStep();
    }
  };
}

/** Stop correcting when the person scrolls, while allowing pinch zoom. */
export function observeScrollIntent(
  stop: () => void,
  target: () => HTMLElement | null,
): () => void {
  const insideCoach = (node: EventTarget | null): boolean =>
    node instanceof Element && node.closest(".coach") !== null;
  const onWheel = (event: WheelEvent): void => {
    if (!event.ctrlKey && !insideCoach(event.target)) stop();
  };
  const onTouchMove = (event: TouchEvent): void => {
    if (event.touches.length < 2 && !insideCoach(event.target)) stop();
  };
  const onPointerMove = (event: PointerEvent): void => {
    if (
      event.pointerType !== "touch" &&
      event.buttons !== 0 &&
      !insideCoach(event.target)
    )
      stop();
  };
  const onPointerDown = (event: PointerEvent): void => {
    const element = event.target;
    if (
      element instanceof Element &&
      !insideCoach(element) &&
      !target()?.contains(element)
    )
      stop();
  };
  const onKey = (event: KeyboardEvent): void => {
    if (
      event.key === "Tab" ||
      ([
        "ArrowUp",
        "ArrowDown",
        "PageUp",
        "PageDown",
        "Home",
        "End",
        " ",
      ].includes(event.key) &&
        !(
          event.target instanceof Element &&
          event.target.closest(
            ".coach, input, textarea, select, [contenteditable=true]",
          )
        ))
    )
      stop();
  };
  window.addEventListener("pointerdown", onPointerDown, true);
  window.addEventListener("wheel", onWheel, { capture: true, passive: true });
  window.addEventListener("touchmove", onTouchMove, {
    capture: true,
    passive: true,
  });
  window.addEventListener("pointermove", onPointerMove, true);
  window.addEventListener("keydown", onKey, true);
  return () => {
    window.removeEventListener("pointerdown", onPointerDown, true);
    window.removeEventListener("wheel", onWheel, true);
    window.removeEventListener("touchmove", onTouchMove, true);
    window.removeEventListener("pointermove", onPointerMove, true);
    window.removeEventListener("keydown", onKey, true);
  };
}

// Focus the step's control. Text fields are selected so a gesture can replace the default.
function focusRequiredButton(id: string | null) {
  if (!id) return false;
  if (focusGuideTextTarget(id)) return true;
  const target = resolveGuideTargetElement(id);
  if (target instanceof HTMLButtonElement && !target.disabled)
    target.focus({ preventScroll: true });
  return target !== null && document.activeElement === target;
}
