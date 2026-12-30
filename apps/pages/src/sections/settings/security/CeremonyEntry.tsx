import { useEffect, useRef } from "react";
import { FieldShell } from "../../../components/FieldShell.js";
import { isTouchPointer } from "../../../lib/gestures.js";

/** A ceremony asking for a single answer. The sheet first focuses Close
 * in its layout effect. On desktop, wait until the field is enabled, then hand it the
 * caret once. Resending a code and editing the answer must not move it. */
export function CeremonyEntry(
  props: Omit<Parameters<typeof FieldShell>[0], "inputRef">,
) {
  const input = useRef<HTMLInputElement>(null);
  const landed = useRef(false);
  useEffect(() => {
    const field = input.current;
    if (!field || props.disabled || landed.current || isTouchPointer()) return;
    landed.current = true;
    const held = document.activeElement;
    if (
      held &&
      held !== document.body &&
      !field.closest(".sheet")?.contains(held)
    )
      return;
    field.focus();
  }, [props.disabled]);
  return <FieldShell {...props} inputRef={input} />;
}
