import {
  type Explanation,
  explainTarget,
  explanationFor,
} from "./explanation.js";

/** The one explanation on screen, beside the control it is about. */
export type OpenExplanation = Explanation &
  Readonly<{
    anchor: HTMLElement;
    /** Bumped per ask, so asking twice about one control redraws it. */
    seq: number;
  }>;

let open: OpenExplanation | null = null;
let seq = 0;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function explanationSnapshot(): OpenExplanation | null {
  return open;
}

export function subscribeExplanation(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Explain whatever `from` is inside of. Returns false, drawing nothing, when
 * it is inside no control (plain text, empty page).
 */
export function explain(from: Element | null): boolean {
  const anchor = explainTarget(from);
  if (!anchor) return false;
  seq += 1;
  open = { ...explanationFor(anchor), anchor, seq };
  emit();
  return true;
}

/** Explain what holds the cursor: a tree's current row, or the focus. */
export function explainFocused(): boolean {
  return explain(focusedControl());
}

/** Put the explanation away; true when one was showing. */
export function closeExplanation(): boolean {
  if (!open) return false;
  open = null;
  emit();
  return true;
}

/** What a key press is about: the row a tree's cursor is on, or the focus. */
export function focusedControl(): Element | null {
  const focused = document.activeElement;
  const row = focused?.getAttribute("aria-activedescendant");
  return (row ? document.getElementById(row) : null) ?? focused;
}
