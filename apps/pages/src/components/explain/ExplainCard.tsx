import {
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  type OpenExplanation,
  closeExplanation,
  explanationSnapshot,
  subscribeExplanation,
} from "../../lib/explain/explanation.js";
import {
  type MenuPlacement,
  clampToViewport,
} from "../context-menu/menu-model.js";
import { asSheet } from "../context-menu/phone-menu.js";
import { IconX } from "../Icons.js";
import "../context-menu/context-menu.css";

/**
 * The answer to "what is this?" (ADR 0229), drawn beside the control it is
 * about, or along the bottom edge under a finger. It is the one sentence that
 * was asked for, so it is content, not a caption (DESIGN.md § Explain).
 *
 * It takes no focus: the cursor stays on the control, so the next key still
 * moves through the tree. It is read aloud once, through its live region.
 * Escape, a press anywhere else, the cursor moving, or a scroll closes it.
 */
export function ExplainCard() {
  const open = useSyncExternalStore(
    subscribeExplanation,
    explanationSnapshot,
    explanationSnapshot,
  );
  const card = useRef<HTMLDivElement>(null);
  const sheet = open ? asSheet() : false;
  const placed = useExplainPlacement(open, sheet, card);
  useExplainDismissal(open, sheet, card);

  if (!open) return null;
  return (
    <div
      ref={card}
      key={open.seq}
      className={`explain-card${sheet ? " explain-card--sheet" : ""}`}
      role="note"
      aria-live="polite"
      aria-label={`About ${open.subject}`}
      data-testid="explain-card"
      style={
        sheet
          ? undefined
          : {
              left: placed?.left ?? 0,
              top: placed?.top ?? 0,
              opacity: placed ? undefined : 0,
            }
      }
    >
      <p className="explain-card__subject">{open.subject}</p>
      <p className="explain-card__text">{open.text}</p>
      {open.keys ? (
        <p className="explain-card__keys">
          <kbd>{open.keys}</kbd>
        </p>
      ) : null}
      <button
        type="button"
        className="icon-btn explain-card__close"
        aria-label="Close explanation"
        title="Close explanation"
        tabIndex={-1}
        onClick={() => closeExplanation()}
      >
        <IconX size={14} />
      </button>
    </div>
  );
}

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
