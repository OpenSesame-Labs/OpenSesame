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
import { focusFieldWithoutJitter } from "../../sections/vault/focus-field-without-jitter.js";
import { runningTourPresentIndex, runningTourProgram } from "../tour-runner.js";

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
  // Same gesture as the tour step, so iOS still opens the keyboard. The vault
  // helper focuses without the second scroll that fights WebKit.
  focusFieldWithoutJitter(target);
  selectAll(target);
  return target.ownerDocument.activeElement === target;
}

/** The beat the tour cursor is inside. Presenting indexes are unique; target ids are not. */
function beatAtCursor(beats: readonly GuideBeat[], cursor: number): number {
  const presented = beats.findIndex((beat) => beat.present === cursor);
  if (presented >= 0) return presented;
  return beats.findIndex((beat) => cursor >= beat.start && cursor < beat.end);
}

/**
 * Which beat is on screen. The live presenting index wins: `tour.step` can
 * name an earlier beat that happens to share the same target id.
 */
function beatOrdinal(tour: GuideTourView, beats: readonly GuideBeat[]): number {
  const cursor = runningTourPresentIndex();
  if (cursor !== null) {
    const at = beatAtCursor(beats, cursor);
    if (at >= 0) return at;
  }
  if (tour.kind === "close") return beats.length - 1;
  const byStep = tour.step - 1;
  return byStep >= 0 && byStep < beats.length ? byStep : -1;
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
  if (ordinal < 0) return null;
  return beats[ordinal + direction]?.target ?? null;
}

export function focusStepTextTarget(
  tour: GuideTourView,
  direction: -1 | 1,
): boolean {
  return focusGuideTextTarget(adjacentTourTarget(tour, direction));
}

function beatClaimsActivation(beat: GuideBeat, id: GuideTargetId): boolean {
  const until: WaitInstruction | null = beat.until;
  // The beat on screen is the one the runtime is presenting. An activation
  // wait names the control that finishes that beat. The spotlight can be a
  // different control, and activating the spotlight must not focus ahead.
  if (until?.subject === "target" && until.event === "activate") {
    return until.target === id;
  }
  return beat.target === id;
}

let activationFocusInstalled = false;

/**
 * After a clicked guide control, focus the next step's text field in that turn.
 * The field is the successor of the beat on screen. A repeated target id must
 * not send focus to the first beat that happens to name it.
 */
export function installGuideTextActivationFocus(): void {
  if (activationFocusInstalled) return;
  activationFocusInstalled = true;
  setGuideActivationFollow((id) => {
    const program = runningTourProgram();
    const cursor = runningTourPresentIndex();
    if (!program || cursor === null) return;
    const beats = planGuideSteps(program).beats;
    const index = beatAtCursor(beats, cursor);
    const beat = index < 0 ? undefined : beats[index];
    if (!beat || !beatClaimsActivation(beat, id)) return;
    focusGuideTextTarget(beats[index + 1]?.target);
  });
}
