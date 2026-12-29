import type { RefObject } from "react";
import { useLayoutEffect, useRef } from "react";
import { handlePaneEscape } from "./pane-escape.js";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

/**
 * Keep keyboard focus inside a modal sheet and restore its trigger on close.
 * `initial` is where focus lands on open; a ref that holds no element by then
 * (a field a touch screen skips, one not drawn on this arrival) lands on
 * `fallback` instead, so focus is never left behind the scrim.
 */
export function useModalFocus(
  open: boolean,
  container: RefObject<HTMLElement | null>,
  initial: RefObject<HTMLElement | null>,
  close: () => void,
  fallback?: RefObject<HTMLElement | null>,
): void {
  // The latest `close`, read when a key arrives. A caller passes a new
  // function on every render; keying the effect on it would re-run it — and
  // pull focus back to `initial` — each time the sheet's state changed.
  const latestClose = useRef(close);
  latestClose.current = close;
  // The sheet is visible as soon as the commit paints. Install focus and the
  // Escape/Tab boundary in that same commit so an immediate key cannot reach
  // an unguarded modal between paint and a passive effect.
  useLayoutEffect(() => {
    if (!open) return;
    const trigger = document.activeElement;
    (initial.current ?? fallback?.current)?.focus();

    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key === "Escape") {
        // Support sits above ceremony sheets. Both listen on window; without
        // this, Escape would close every open sheet at once. The nav drawer is
        // a modal surface of the same kind — it is in this list or Escape
        // finds no topmost surface at all and closes nothing.
        const sheets = document.querySelectorAll(".sheet, .drawer");
        const top = sheets.item(sheets.length - 1);
        if (container.current !== top) return;
        handlePaneEscape(event);
        if (event.defaultPrevented) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        latestClose.current();
        return;
      }
      if (event.key === "Tab") trapTab(event, container.current);
    };

    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (trigger instanceof HTMLElement) trigger.focus();
    };
  }, [container, fallback, initial, open]);
}

/**
 * Whether Tab can land here now. A control inside a closed `<details>` (other
 * than its summary), a `hidden` or `inert` subtree, or one not rendered keeps
 * its tabIndex but takes no focus; walking onto it would stall the cycle.
 */
function canFocus(element: HTMLElement): boolean {
  if (element.closest("[hidden], [inert]")) return false;
  const closed = element.closest("details:not([open])");
  if (closed) {
    const summary = element.closest("summary");
    if (summary?.parentElement !== closed) return false;
  }
  return element.checkVisibility?.() ?? true;
}

/**
 * What is open over the page: the top modal sheet, or the popup a pressed
 * control names. The page behind either cannot be used until it closes.
 */
export function openSurface(): HTMLElement | null {
  const modals = [
    ...document.querySelectorAll<HTMLElement>('[aria-modal="true"]'),
  ].filter(canFocus);
  const popup = document
    .querySelector('[aria-haspopup][aria-expanded="true"][aria-controls]')
    ?.getAttribute("aria-controls");
  return modals.at(-1) ?? (popup ? document.getElementById(popup) : null);
}

/**
 * Puts the keyboard on the first control of `surface`. A text field comes last:
 * focusing one on a phone opens the on-screen keyboard over what is open.
 */
export function focusInto(surface: HTMLElement): boolean {
  const controls = [...surface.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (element) => element.tabIndex >= 0 && canFocus(element),
  );
  const first =
    controls.find((element) => !element.matches("input, textarea")) ??
    controls[0];
  first?.focus();
  return first !== undefined && document.activeElement === first;
}

/** One Tab step through a list that spans the sheet and the coach card. */
function walkJoined(
  focusable: readonly HTMLElement[],
  active: Element | null,
  backwards: boolean,
): void {
  const at = active instanceof HTMLElement ? focusable.indexOf(active) : -1;
  if (at < 0) {
    (backwards ? focusable.at(-1) : focusable[0])?.focus();
    return;
  }
  const step = backwards ? -1 : 1;
  focusable[(at + step + focusable.length) % focusable.length]?.focus();
}

function trapTab(event: KeyboardEvent, pane: HTMLElement | null): void {
  // A tutorial's coach card guides the person through the sheet, so its
  // controls share the sheet's Tab cycle: Next stays reachable by keyboard.
  const coach = document.querySelector<HTMLElement>(".coach");
  const focusable = [pane, coach]
    .flatMap((root) =>
      Array.from(root?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []),
    )
    .filter((element) => element.tabIndex >= 0 && canFocus(element));
  const first = focusable[0];
  const last = focusable.at(-1);
  if (!first || !last) {
    event.preventDefault();
    return;
  }
  const active = document.activeElement;
  if (coach) {
    // The coach is drawn after the shell, not after the sheet, so the
    // browser's own order would leave the sheet for the background. Walk
    // the joined list ourselves across both boundaries.
    event.preventDefault();
    walkJoined(focusable, active, event.shiftKey);
    return;
  }
  if (active === pane) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  } else if (!pane?.contains(active)) {
    event.preventDefault();
    first.focus();
  } else if (event.shiftKey && active === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}
