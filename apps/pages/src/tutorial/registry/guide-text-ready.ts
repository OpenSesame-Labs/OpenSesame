/**
 * `data-guide-text-ready` on a guide text field.
 * True when the value differs from the value at bind time, or on blur when
 * the trimmed value is not empty. The predicate is only that boolean.
 */

import { setGuideTextReady } from "@opensesame/app-core/tutorial/registry/state.js";
import type { GuideTargetId } from "@opensesame/guide-lang";
import { useCallback, useRef } from "react";
import { useGuideTarget } from "./react.jsx";

type Field = HTMLInputElement | HTMLTextAreaElement;

const syncs = new WeakMap<Field, () => void>();

export function attachGuideTextReady(
  id: GuideTargetId,
  field: Field,
): () => void {
  const entry = field.value;
  let blurred = false;
  const sync = (): void => {
    const value = field.value;
    const differs = value !== entry && value.trim() !== "";
    const ready = differs || (blurred && value.trim() !== "");
    field.setAttribute("data-guide-text-ready", ready ? "true" : "false");
    setGuideTextReady(id, ready);
  };
  const onInput = (): void => sync();
  const onBlur = (): void => {
    blurred = true;
    sync();
  };
  field.addEventListener("input", onInput);
  field.addEventListener("blur", onBlur);
  syncs.set(field, sync);
  sync();
  return () => {
    field.removeEventListener("input", onInput);
    field.removeEventListener("blur", onBlur);
    syncs.delete(field);
    field.removeAttribute("data-guide-text-ready");
    setGuideTextReady(id, false);
  };
}

/** Re-read a controlled value that changed without an input event. */
export function refreshGuideTextReady(field: Field): void {
  syncs.get(field)?.();
}

/** Bind a guide target and keep its text-ready marker in step with the field. */
export function useGuideTextTarget<E extends Field>(
  id: GuideTargetId,
): (element: E | null) => void {
  const guide = useGuideTarget<E>(id);
  const release = useRef<(() => void) | null>(null);
  return useCallback(
    (element: E | null) => {
      release.current?.();
      release.current = null;
      // Subscribers arm their attribute observer from this notification. The
      // flag has to be on the node already, or a later false → true is missed.
      if (element) release.current = attachGuideTextReady(id, element);
      guide(element);
    },
    [guide, id],
  );
}
