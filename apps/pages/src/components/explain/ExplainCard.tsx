import { useRef, useSyncExternalStore } from "react";
import {
  closeExplanation,
  explanationSnapshot,
  subscribeExplanation,
} from "../../lib/explain/explain-store.js";
import { asSheet } from "../context-menu/phone-menu.js";
import { IconX } from "../Icons.js";
import {
  useExplainDismissal,
  useExplainPlacement,
} from "./use-explain-card.js";
import "./explain-card.css";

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
