import { type RefObject, useEffect, useLayoutEffect, useState } from "react";
import {
  type OpenExplanation,
  closeExplanation,
} from "../../lib/explain/explain-store.js";
import {
  type MenuPlacement,
  clampToViewport,
} from "../context-menu/menu-model.js";

/** Where a floating card sits: under its control, inside the viewport. */
export function useExplainPlacement(
  open: OpenExplanation | null,
  sheet: boolean,
  card: RefObject<HTMLDivElement | null>,
): MenuPlacement | null {
  const [placed, setPlaced] = useState<MenuPlacement | null>(null);
  useLayoutEffect(() => {
    if (!open || sheet) {
      setPlaced(null);
      return;
    }
    const at = open.anchor.getBoundingClientRect();
    const size = card.current?.getBoundingClientRect();
    setPlaced(
      clampToViewport(
        at.left,
        at.bottom + 4,
        size?.width ?? 0,
        size?.height ?? 0,
        {
          width: window.innerWidth,
          height: window.innerHeight,
        },
      ),
    );
  }, [open, sheet, card]);
  return placed;
}

/** Keys that leave the card up: modifiers, and `K` asking again. */
const KEEPS = new Set(["Shift", "Control", "Alt", "Meta", "K"]);

function inside(
  card: RefObject<HTMLDivElement | null>,
  target: EventTarget | null,
) {
  return target instanceof Node && card.current?.contains(target) === true;
}

/**
 * The card goes when the person moves on: Escape, any other key, a press
 * elsewhere, focus leaving the control (or the tree whose cursor is on it),
 * a resize, or — while it floats beside the control — a scroll.
 */
export function useExplainDismissal(
  open: OpenExplanation | null,
  sheet: boolean,
  card: RefObject<HTMLDivElement | null>,
): void {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeExplanation();
      } else if (!KEEPS.has(event.key)) closeExplanation();
    };
    const onPress = (event: PointerEvent) => {
      if (!inside(card, event.target)) closeExplanation();
    };
    const onFocus = (event: FocusEvent) => {
      const at = event.target;
      if (at instanceof Node && at.contains(open.anchor)) return;
      if (inside(card, at)) return;
      // A menu's Explain entry hands focus back through the menu.
      if (at instanceof Element && at.closest(".ctxmenu")) return;
      closeExplanation();
    };
    const onMove = () => closeExplanation();
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPress, true);
    window.addEventListener("focusin", onFocus, true);
    window.addEventListener("resize", onMove);
    if (!sheet) window.addEventListener("scroll", onMove, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onPress, true);
      window.removeEventListener("focusin", onFocus, true);
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
    };
  }, [open, sheet, card]);

  // The control went away (a route change, a row filtered out).
  useEffect(() => {
    if (open && !open.anchor.isConnected) closeExplanation();
  });
}
