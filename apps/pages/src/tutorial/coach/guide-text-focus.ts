/**
 * Focus a guide text field from the same click that moves the tour.
 * iOS only opens the keyboard for focus() called inside that gesture.
 */

import {
  resolveGuideTargetElement,
  setGuideActivationFollow,
} from "@opensesame/app-core/tutorial/registry/targets.js";
import type { GuideTargetId, WaitInstruction } from "@opensesame/guide-lang";
import {
  type GuideBeat,
  type GuideTourView,
  planGuideSteps,
} from "@opensesame/guide-runtime";
import { runningTourProgram } from "../tour-runner.js";

type TextControl = HTMLInputElement | HTMLTextAreaElement | HTMLElement;

const NON_TEXT_INPUT = new Set([
  "button",
  "checkbox",
  "radio",
  "submit",
  "file",
  "reset",
  "image",
  "hidden",
  "range",
  "color",
]);

function contentEditable(node: HTMLElement): boolean {
  if (node.isContentEditable) return true;
  const flag = node.getAttribute("contenteditable");
  return flag !== null && flag.toLowerCase() !== "false";
}

export function isGuideTextControl(
  node: EventTarget | null,
): node is TextControl {
  if (!(node instanceof HTMLElement)) return false;
  if (node instanceof HTMLTextAreaElement) return true;
  if (contentEditable(node)) return true;
  return node instanceof HTMLInputElement && !NON_TEXT_INPUT.has(node.type);
}

function selectAll(target: TextControl): void {
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement
  ) {
    const length = target.value.length;
    try {
      target.setSelectionRange(0, length);
    } catch {
      // Some input types reject a selection range.
    }
    return;
  }
  const doc = target.ownerDocument;
  const selection = doc.getSelection();
  if (!selection) return;
  const range = doc.createRange();
  range.selectNodeContents(target);
  selection.removeAllRanges();
  selection.addRange(range);
}

/** Focus `id` and select its text so the next key replaces a default. */
export function focusGuideTextTarget(id: string | null | undefined): boolean {
  if (!id) return false;
  const target = resolveGuideTargetElement(id as GuideTargetId);
  if (!isGuideTextControl(target)) return false;
  target.focus();
  selectAll(target);
  return target.ownerDocument.activeElement === target;
}

function beatOrdinal(tour: GuideTourView, beats: readonly GuideBeat[]): number {
  if (tour.kind === "close") return beats.length - 1;
  const byStep = tour.step - 1;
  const beat = beats[byStep];
  if (beat && (beat.target === tour.target || tour.target === null)) {
    return byStep;
  }
  const found = beats.findIndex((item) => item.target === tour.target);
  return found >= 0 ? found : byStep;
}

/** The target of the beat Next or Back would open, when a tour is running. */
export function adjacentTourTarget(
  tour: GuideTourView,
  direction: -1 | 1,
): string | null {
  const program = runningTourProgram();
  if (!program) return null;
  const beats = planGuideSteps(program).beats;
  const ordinal = beatOrdinal(tour, beats);
  return beats[ordinal + direction]?.target ?? null;
}

export function focusStepTextTarget(
  tour: GuideTourView,
  direction: -1 | 1,
): boolean {
  return focusGuideTextTarget(adjacentTourTarget(tour, direction));
}

function activationBeatIndex(
  beats: readonly GuideBeat[],
  id: GuideTargetId,
): number {
  return beats.findIndex((beat) => {
    if (beat.target === id) return true;
    const until: WaitInstruction | null = beat.until;
    return (
      until?.subject === "target" &&
      until.event === "activate" &&
      until.target === id
    );
  });
}

let activationFocusInstalled = false;

/** After a clicked guide control, focus the next step's text field in that turn. */
export function installGuideTextActivationFocus(): void {
  if (activationFocusInstalled) return;
  activationFocusInstalled = true;
  setGuideActivationFollow((id) => {
    const program = runningTourProgram();
    if (!program) return;
    const beats = planGuideSteps(program).beats;
    const index = activationBeatIndex(beats, id);
    if (index < 0) return;
    focusGuideTextTarget(beats[index + 1]?.target);
  });
}
