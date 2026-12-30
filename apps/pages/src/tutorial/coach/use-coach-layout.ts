import {
  resolveGuideTargetElement,
  subscribeToGuideTargets,
} from "@opensesame/app-core/tutorial/registry/targets.js";
import type { GuideTourView } from "@opensesame/guide-runtime";
import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useSyncExternalStore,
} from "react";
import { padded } from "./CoachParts.js";
import { createStepTarget, fieldWithButton } from "./coach-fields.js";
import {
  type Box,
  COACH_MARGIN,
  CONSTRAINED_CARD_HEIGHT,
  type CoachPlacement,
  NARROW_VIEWPORT_WIDTH,
  SHORT_VIEWPORT_HEIGHT,
  type Size,
  clearOfDock,
  isTightViewport,
  phoneCardHeightLimit,
  placeCoach,
} from "./placement.js";
import { useGlide } from "./use-coach-behavior.js";
import {
  useLiveRect,
  useMeasured,
  usePhoneLayout,
  useSafeInsets,
  useViewport,
} from "./use-geometry.js";

function recoverySnapshot(): "edit" | "options" | "pepper" | "" {
  const save = resolveGuideTargetElement("item.editor.save");
  if (save) {
    if (save.getAttribute("data-guide-pepper-recovery") !== "save") return "";
    return resolveGuideTargetElement("editor.pepper-options")
      ? "pepper"
      : "options";
  }
  const edit = resolveGuideTargetElement("item.edit");
  return edit?.getAttribute("data-guide-pepper-recovery") === "edit"
    ? "edit"
    : "";
}

function copyRecoverySnapshot() {
  return (
    recoverySnapshot() ||
    (resolveGuideTargetElement("item.editor.save") ? ("save" as const) : "")
  );
}

function generationRecoverySnapshot(): "options" | "pepper" | "" {
  const generate = resolveGuideTargetElement("editor.generate-password");
  if (generate?.getAttribute("data-guide-pepper-recovery") !== "generate")
    return "";
  return resolveGuideTargetElement("editor.pepper-options")
    ? "pepper"
    : "options";
}

function subscribeRecovery(listener: () => void): () => void {
  const observer = new MutationObserver(listener);
  // A target can mount while hidden and become pointable without a new ref.
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-guide-pepper-recovery"],
    subtree: true,
  });
  const unsubscribe = subscribeToGuideTargets(listener);
  return () => {
    unsubscribe();
    observer.disconnect();
  };
}

const noRecovery = () => "" as const;
const noSubscription = () => () => {};
const RECOVERY_TARGETS = {
  edit: "item.edit",
  options: "editor.password-options",
  pepper: "editor.pepper-options",
  save: "item.editor.save",
} as const;

function saveRecoverySnapshot() {
  return recoverySnapshot() || generationRecoverySnapshot();
}

function useRecoveryTarget(tour: GuideTourView, firstPassword: boolean) {
  const saving = firstPassword && tour.target === "item.editor.save";
  const copying = firstPassword && tour.target === "item.copy-generated";
  const generating =
    firstPassword && tour.target === "editor.generate-password";
  const recovery = useSyncExternalStore(
    saving || copying || generating ? subscribeRecovery : noSubscription,
    saving
      ? saveRecoverySnapshot
      : copying
        ? copyRecoverySnapshot
        : generating
          ? generationRecoverySnapshot
          : noRecovery,
    noRecovery,
  );
  return {
    recovery,
    target: recovery ? RECOVERY_TARGETS[recovery] : tour.target,
  };
}

function missingTarget(
  target: GuideTourView["target"],
  tour: GuideTourView,
  rect: Box | null,
): boolean {
  return (
    target !== null &&
    ((tour.degraded && target === tour.target) || rect === null)
  );
}

/** At high zoom the ring may meet the card edge, but the target stays clear. */
function targetForPlacement(
  rect: Box | null,
  paddedRect: Box | null,
  viewport: {
    width: number;
    height: number;
    offsetLeft: number;
    offsetTop: number;
  },
): Box | null {
  if (rect === null || !isTightViewport(viewport)) return paddedRect;
  return {
    ...rect,
    left: rect.left - viewport.offsetLeft,
    top: rect.top - viewport.offsetTop,
  };
}

/** The field and button together, when a card above them leaves both clear. */
function clearPair(
  pair: Box | null,
  viewport: ViewportFrame,
  card: Size | null,
  topInset: number,
): Box | null {
  if (pair === null || card === null) return null;
  const box = toVisualFrame(padded(pair), viewport);
  return box.top >= card.height + COACH_MARGIN + topInset ? box : null;
}

function sizeFlags(
  viewport: { width: number; height: number; scale: number },
  maxHeight: number | undefined,
) {
  const narrow = viewport.width < NARROW_VIEWPORT_WIDTH;
  return {
    narrow,
    short:
      narrow && viewport.height < SHORT_VIEWPORT_HEIGHT && viewport.scale > 1,
    constrained:
      narrow ||
      (maxHeight !== undefined && maxHeight < CONSTRAINED_CARD_HEIGHT),
  };
}

type ViewportFrame = { offsetLeft: number; offsetTop: number };

/**
 * A bottom-docked card owns the screen's bottom edge while it is there, and
 * the coach layer sits above everything (coach.css). The card publishes how
 * far up it reaches, so a fixed block that lives at that edge — the toast
 * stack — stacks above the sheet instead of under it, and an offer's keys
 * stay reachable while the card is up. Nothing is published for any other
 * placement, and the value leaves with the card.
 */
function useDockedEdge(
  placement: CoachPlacement | null,
  card: Size | null,
  bottomOffset: number,
): void {
  const docked =
    card !== null && placement?.kind === "dock" && placement.edge === "bottom"
      ? `${Math.ceil(card.height + bottomOffset)}px`
      : null;
  useLayoutEffect(() => {
    if (docked === null) return;
    const root = document.documentElement;
    root.style.setProperty("--coach-dock-end", docked);
    return () => {
      root.style.removeProperty("--coach-dock-end");
    };
  }, [docked]);
}

/**
 * One coordinate space per consumer, with the conversions between them
 * named. `visibleTargetRect` and `getBoundingClientRect` report in the
 * layout viewport's client coordinates — the space `elementsFromPoint` and
 * pointer `clientX`/`clientY` use, so the uncovered probe and the measured
 * rect can never disagree. `placeCoach` works in the visual viewport's
 * frame (its viewport is the visual size), so a target rect crosses in
 * through `toVisualFrame`. The card, ring and dim are `position: fixed`,
 * which positions against the layout viewport, so every placement crosses
 * back out through `toLayoutFrame`. With no pinch zoom the visual viewport
 * sits at the layout viewport's origin, the offsets are zero and both
 * directions are the identity.
 */
function toVisualFrame<T extends { left: number; top: number }>(
  box: T,
  viewport: ViewportFrame,
): T {
  return {
    ...box,
    left: box.left - viewport.offsetLeft,
    top: box.top - viewport.offsetTop,
  };
}

function toLayoutFrame<T extends { left: number; top: number }>(
  box: T,
  viewport: ViewportFrame,
): T {
  return {
    ...box,
    left: box.left + viewport.offsetLeft,
    top: box.top + viewport.offsetTop,
  };
}

/** Where the step's control, or the field being typed in for it, is now. */
function useStepRect(
  target: GuideTourView["target"],
  tour: GuideTourView,
  stepKey: string,
) {
  const unavailable = tour.degraded && target === tour.target;
  const resolveControl = useCallback(
    () =>
      unavailable || target === null ? null : resolveGuideTargetElement(target),
    [unavailable, target],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: each step starts from its own field.
  const stepTarget = useMemo(createStepTarget, [stepKey]);
  const rect = useLiveRect(
    useCallback(
      () => stepTarget(target, resolveControl()),
      [stepTarget, target, resolveControl],
    ),
    stepKey,
  );
  return { rect, resolveControl };
}

/**
 * Where everything goes for one step: the aperture around the lit control,
 * the card beside it, and whether the control is there at all. Pure
 * arithmetic over what the page reports each frame.
 */
export function useCoachLayout(
  runId: number,
  tour: GuideTourView,
  card: RefObject<HTMLElement | null>,
  firstPassword: boolean,
) {
  const { recovery, target } = useRecoveryTarget(tour, firstPassword);
  // Opening the generator can mount the pepper choice below the phone's
  // scrollport, where the next step points. Reveal it once, without moving
  // keyboard focus.
  useEffect(() => {
    if (tour.target !== "editor.password-options") return;
    let previous = resolveGuideTargetElement("editor.pepper-options");
    return subscribeToGuideTargets(() => {
      const next = resolveGuideTargetElement("editor.pepper-options");
      if (next && next !== previous) {
        next.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      }
      previous = next;
    });
  }, [tour.target]);
  const stepKey = `${runId}:${tour.kind}:${tour.step}:${target ?? ""}`;
  const { rect, resolveControl } = useStepRect(target, tour, stepKey);
  const viewport = useViewport();
  const phone = usePhoneLayout();
  const insets = useSafeInsets();
  const size = useMeasured(card, `${stepKey}:${tour.message}:${phone}`);
  const box = rect === null ? null : padded(rect);
  // Cross into the visual viewport's frame for placement (see toVisualFrame).
  const relativeBox = box === null ? null : toVisualFrame(box, viewport);
  const pair = phone ? fieldWithButton(target, resolveControl(), rect) : null;
  const placementBox =
    clearPair(pair, viewport, size, insets.top) ??
    targetForPlacement(rect, relativeBox, viewport);
  const relativePlacement =
    size === null
      ? null
      : placeCoach({
          viewport,
          card: size,
          target: placementBox,
          prefer: tour.side,
          phone,
          insets,
        });
  // Cross back out for the fixed-positioned card (see toLayoutFrame). A
  // docked card is placed by the CSS offsets in `viewportDockStyle`, which
  // already carry the visual viewport's frame, so it does not shift here.
  const placement =
    relativePlacement && relativePlacement.kind !== "dock"
      ? toLayoutFrame(relativePlacement, viewport)
      : relativePlacement;
  const relativeHole =
    relativeBox !== null && size !== null && placement?.kind === "dock"
      ? clearOfDock(relativeBox, viewport, size, placement.edge, insets)
      : relativeBox;
  // The ring and the dim panels are fixed-positioned too: back to layout
  // frame, where the measured rect and the probe coordinates already are.
  const hole =
    relativeHole === null ? null : toLayoutFrame(relativeHole, viewport);
  const maxHeight = phone
    ? phoneCardHeightLimit(viewport, placementBox, insets)
    : undefined;
  useDockedEdge(placement, size, viewport.bottomOffset);
  return {
    stepKey,
    target,
    recovery,
    viewport,
    hole,
    placement,
    maxHeight,
    ...sizeFlags(viewport, maxHeight),
    gliding: useGlide(stepKey),
    // A control that was on screen and is gone — the person navigated away —
    // is the same situation as one that never appeared.
    missing: missingTarget(target, tour, rect),
  };
}
