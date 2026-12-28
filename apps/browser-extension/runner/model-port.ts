import {
  type Control,
  type ControlPort,
  type Goal,
  decide,
} from "@opensesame/cua-password-reset/control-decision";
import { modelLabel, stableObservation, unchanged } from "./observation";
import type { StepPages } from "./ports";
import { semanticBoard } from "./semantic-board";

// Background tabs can defer page timers. Wait for the actual attribute
// mutation instead of guessing a delay or sleeping on every action.
function ready(pages: StepPages, selector: string) {
  return async () => (await pages.waitFor(selector, 1800, true)) === "ok";
}

// The value stays in this closure, outside the model's input and output.
export function pageControl(
  pages: StepPages,
  selector: string,
  value?: string,
  recheck?: () => Promise<boolean>,
  login?: string[],
): ControlPort {
  let seen: (Control & { loginSubmit?: boolean }) | null = null;
  const read = async () => (await pages.control?.(selector, login)) ?? null;
  const labelFor = (field: Control & { loginSubmit?: boolean }) =>
    field.loginSubmit ? "Sign in" : modelLabel(field.label);
  return {
    async observe() {
      seen = await stableObservation(read, ready(pages, selector));
      return seen && { ...seen, label: labelFor(seen) };
    },
    async fill() {
      return (
        seen !== null &&
        value !== undefined &&
        unchanged(seen, await read()) &&
        (await pages.fill(selector, value, seen)) === "ok"
      );
    },
    async press(label) {
      return (
        seen !== null &&
        labelFor(seen) === label &&
        value === undefined &&
        // A login button may be visible from the start but enabled only
        // after the site validates every input. Never force it enabled.
        (await ready(pages, selector)()) &&
        (!recheck || (await recheck())) &&
        unchanged(seen, await read()) &&
        (await pages.submit(selector, seen.label)) === "ok"
      );
    },
  };
}

/** A field that names its password purpose may only be used for that one. */
function purposeAllows(purpose: string | undefined, permit: Goal) {
  if (purpose === "new-password") return permit === "new";
  if (purpose === "current-password") return permit === "current";
  return true;
}

export async function driveChange(
  pages: StepPages,
  selector: string,
  permit: Goal,
  value?: string,
  recheck?: () => Promise<boolean>,
) {
  const read = async () => {
    const board = await pages.board?.(selector);
    return board && board.approved >= 0 ? board : null;
  };
  const board = await stableObservation(read, ready(pages, selector));
  if (!board) return false;
  const normalized = semanticBoard(board.fields);
  if (!normalized) return false;
  const move = decide("change", normalized);
  if (!move || move.index !== board.approved || move.action !== permit)
    return false;
  const target = board.fields[move.index];
  if (!target || !purposeAllows(target.autocomplete, permit)) return false;
  if (move.action === "save") {
    if (recheck && (!(await recheck()) || !unchanged(board, await read())))
      return false;
    return (await pages.submit(selector, target.label)) === "ok";
  }
  return (
    value !== undefined &&
    (await pages.fill(selector, value, {
      kind: target.kind,
      label: target.label,
      autocomplete: target.autocomplete,
    })) === "ok"
  );
}
