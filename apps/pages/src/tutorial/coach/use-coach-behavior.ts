import { resolveGuideTargetElement } from "@opensesame/app-core/tutorial/registry/targets.js";
import { isPointable } from "@opensesame/app-core/tutorial/registry/visible-target.js";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { contextMenuOpen, statusBubbleOpen } from "../../lib/keymap-targets.js";
import { focusInto, openSurface } from "../../lib/modal-focus.js";
import type { SupportController } from "../session.js";
import { COACH_EXIT_SELECTOR } from "./CoachParts.js";
import { focusGuideField, guideField } from "./coach-fields.js";
import { focusIsElsewhere, inView } from "./scroll-renderer.js";

/** How long a step change glides, matching `--coach-glide` in the stylesheet. */
const GLIDE_MS = 300;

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
 * Gives the keyboard back to a control that can still use it. Scroll to it only
 * when the tour moved it out of sight: a list taller than a phone would be
 * pulled up over what stood above it.
 */
function takeFocus(element: Element | null): boolean {
  if (
    !(element instanceof HTMLElement) ||
    element === document.body ||
    element === document.documentElement ||
    !isPointable(element)
  )
    return false;
  element.focus({ preventScroll: inView(element) });
  return document.activeElement === element;
}

function useFocusHistory(card: RefObject<HTMLElement | null>) {
  // What last held the keyboard outside the card.
  const lender = useRef<Element | null>(null);
  useLayoutEffect(() => {
    const before = document.activeElement;
    const panel = card.current;
    return () => {
      // The launcher or a panel control may have disappeared while the guide
      // ran. The body is also connected, but focusing it does not give the
      // keyboard a useful starting point. A still-mounted control can become
      // hidden or disabled as well, so check that it actually took focus.
      if (!panel?.contains(document.activeElement) && focusIsElsewhere())
        return;
      // A step can leave a sheet or a list open. The page behind it is out of
      // reach, so the keyboard goes to what is open and not to the page.
      const surface = openSurface();
      if (surface && !surface.contains(before) && focusInto(surface)) return;
      if (takeFocus(before) || takeFocus(lender.current)) return;
      resolveGuideTargetElement("shell.support")?.focus();
    };
  }, [card]);
  // Whose hands were last on the page: the card's, or somewhere else. A step
  // that navigates makes the page move focus on arrival (the vault lands it on
  // its tree); that is the page, not the person, so the card takes it back
  // unless the person's last input went outside the card.
  const lastInputInCard = useRef(true);
  const lastInput = useRef<EventTarget | null>(null);
  useEffect(() => {
    const note = (event: Event): void => {
      lastInput.current = event.target;
      lastInputInCard.current =
        event.target instanceof Node &&
        (card.current?.contains(event.target) ?? false);
    };
    const lend = (event: FocusEvent): void => {
      if (
        event.target instanceof Element &&
        !card.current?.contains(event.target)
      )
        lender.current = event.target;
    };
    document.addEventListener("focusin", lend);
    document.addEventListener("pointerdown", note, true);
    document.addEventListener("keydown", note, true);
    return () => {
      document.removeEventListener("focusin", lend);
      document.removeEventListener("pointerdown", note, true);
      document.removeEventListener("keydown", note, true);
    };
  }, [card]);
  return { lastInputInCard, lastInput };
}

interface StepFocus {
  actionOnly?: boolean;
  target?: string | null;
  required?: boolean | undefined;
  goal?: string | null;
}

function outsideActiveModal(held: Element | null, control: HTMLElement | null) {
  const modal = held?.closest('[aria-modal="true"]');
  return modal && control && !modal.contains(control);
}

// A new draft focuses its primary field. Hand off only within that editor
// and only if the person hasn't already clicked or typed in the field.
function editorLanding(
  held: Element | null,
  field: HTMLInputElement | HTMLTextAreaElement,
  lastInput: EventTarget | null,
) {
  return (
    held instanceof HTMLInputElement &&
    held !== lastInput &&
    !held.value &&
    held.form?.matches("form.editor") &&
    held.form === field.form
  );
}

function focusStepField(
  control: HTMLElement | null,
  held: Element | null,
  previous: Element | null,
  lastInput: EventTarget | null,
  { target, required = false, goal = null }: StepFocus,
) {
  if (!target || !control) return null;
  if (!required && target === "connections.connect.commit") return null;
  const field = guideField(target, control);
  if (
    !field ||
    (held !== field &&
      held !== previous &&
      typingElsewhere(held) &&
      !(target === "item.editor.name" && editorLanding(held, field, lastInput)))
  )
    return null;
  return focusGuideField(field, target, goal, required) ? field : null;
}

function focusAction(
  control: HTMLElement | null,
  card: HTMLElement | null,
  primary: HTMLButtonElement | null,
  { actionOnly, target, required }: StepFocus,
) {
  if (required && control instanceof HTMLButtonElement && !control.disabled) {
    control.focus({ preventScroll: true });
  }
  if (!required || !control || document.activeElement !== control) {
    const focus =
      actionOnly || (required && target)
        ? card?.querySelector<HTMLButtonElement>(COACH_EXIT_SELECTOR)
        : primary;
    focus?.focus({ preventScroll: true });
  }
}

/**
 * Give typing steps the caret and other steps the card or required button.
 * Preserve a person's edits elsewhere and return focus when the tour closes.
 * The card is `visibility: hidden` until it has been measured and placed, and
 * a hidden control cannot take focus, so the first move waits for the placing.
 */
export function useCoachFocus(
  placed: boolean,
  stepKey: string,
  card: RefObject<HTMLElement | null>,
  primary: RefObject<HTMLButtonElement | null>,
  {
    actionOnly = false,
    target = null,
    required = target !== null,
    goal = null,
  }: StepFocus = {},
): void {
  const { lastInputInCard, lastInput } = useFocusHistory(card);
  const arrived = useRef(false);
  const focusedStep = useRef<string | null>(null);
  const guidedField = useRef<Element | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new step, placing, or a change in available actions is the trigger.
  useLayoutEffect(() => {
    if (!placed) return;
    const held = document.activeElement;
    // Repainting Next after validation or opening the soft keyboard must
    // never pull focus back from a control the person moved to.
    if (focusedStep.current === stepKey && held !== document.body) return;
    focusedStep.current = null;
    const control = target ? resolveGuideTargetElement(target) : null;
    if (outsideActiveModal(held, control)) return;
    const field = focusStepField(
      control,
      held,
      guidedField.current,
      lastInput.current,
      {
        target,
        goal,
        required,
      },
    );
    if (field) {
      guidedField.current = field;
      focusedStep.current = stepKey;
      arrived.current = true;
      return;
    }
    if (typingElsewhere(held)) {
      // A start with no gesture in the Support UI: leave the caret where the
      // person is working, and do not claim it on a later step either.
      lastInputInCard.current = false;
    } else if (
      !arrived.current ||
      held === document.body ||
      card.current?.contains(held) ||
      lastInputInCard.current
    ) {
      focusAction(control, card.current, primary.current, {
        actionOnly,
        target,
        required,
      });
    }
    arrived.current = true;
  }, [stepKey, placed, actionOnly, required, target, goal]);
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
