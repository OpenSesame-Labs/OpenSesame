import {
  isPointable,
  visibleTargetRect,
} from "@opensesame/app-core/tutorial/registry/visible-target.js";
import { searchInCommandBar } from "../../lib/command-bar/focus.js";
import type { Box } from "./placement.js";

type Field = HTMLInputElement | HTMLTextAreaElement;

function writable(node: Element | null): node is Field {
  return (
    (node instanceof HTMLTextAreaElement ||
      (node instanceof HTMLInputElement &&
        [
          "text",
          "email",
          "url",
          "tel",
          "number",
          "search",
          "password",
        ].includes(node.type))) &&
    !node.matches(":disabled, [readonly], [aria-disabled=true]") &&
    !node.closest("details:not([open])") &&
    isPointable(node)
  );
}

/** Resolve only fields the step asks for, never an arbitrary input on the page. */
export function guideField(target: string, control: HTMLElement): Field | null {
  if (writable(control)) return control;
  if (
    target === "connections.connect.commit" &&
    control instanceof HTMLButtonElement
  ) {
    // Each provider owns its form. Ignore closed optional settings and other
    // providers, even when more than one method is on the screen.
    const fields = Array.from(control.form?.elements ?? []).filter(writable);
    return fields.find((field) => !field.value.trim()) ?? fields[0] ?? null;
  }
  const selector =
    target === "shell.command-bar"
      ? "#command-bar-input"
      : target === "setup.connectors"
        ? "#directory-endpoint"
        : null;
  const field = selector && control.querySelector(selector);
  return field && writable(field) ? field : null;
}

export function focusGuideField(
  field: Field,
  target: string,
  goal: string | null,
  required: boolean,
): boolean {
  const held = document.activeElement === field;
  if (!held) field.focus({ preventScroll: true });
  if (document.activeElement !== field) return false;
  if (!held && target === "item.editor.password" && required) field.select();
  // Use the same search mode as the slash shortcut. Preserve any draft.
  if (
    target === "shell.command-bar" &&
    goal === "vault.item.find" &&
    !field.value
  )
    searchInCommandBar();
  return true;
}

/** The field being typed in while a connector step waits for its form's button. */
function editedField(
  target: string | null,
  control: HTMLElement | null,
): Field | null {
  const active = document.activeElement;
  return target === "connections.connect.commit" &&
    control instanceof HTMLButtonElement &&
    (active instanceof HTMLInputElement ||
      active instanceof HTMLTextAreaElement) &&
    active.form &&
    active.form === control.form
    ? active
    : null;
}

/**
 * A connector step waits for the button, but the field being typed in can be
 * several screens above it. Keep that field clear of the card until the person
 * scrolls or closes the on-screen keyboard and the button is in view, then keep
 * the button clear instead. Typing again returns to the field.
 */
export function createStepTarget() {
  let typed: {
    field: Field;
    value: string;
    top: number;
    height: number;
    left: boolean;
  } | null = null;
  return (target: string | null, control: HTMLElement | null) => {
    const field = editedField(target, control);
    if (!field || !control) return control;
    const { top } = field.getBoundingClientRect();
    const height = window.visualViewport?.height ?? window.innerHeight;
    if (typed?.field !== field || typed.value !== field.value) {
      // A field above the screen is brought into view before it counts.
      typed = visibleTargetRect(field)
        ? { field, value: field.value, top, height, left: false }
        : null;
      return field;
    }
    typed.left ||= Math.abs(top - typed.top) > 8 || height > typed.height + 8;
    return typed.left && visibleTargetRect(control) ? control : field;
  };
}

/** The lit field and its form's button as one box, while both are on screen. */
export function fieldWithButton(
  target: string | null,
  control: HTMLElement | null,
  lit: Box | null,
): Box | null {
  const button =
    lit && control && editedField(target, control)
      ? visibleTargetRect(control)
      : null;
  if (!lit || !button) return null;
  const left = Math.min(lit.left, button.left);
  const top = Math.min(lit.top, button.top);
  return {
    left,
    top,
    width: Math.max(lit.left + lit.width, button.right) - left,
    height: Math.max(lit.top + lit.height, button.bottom) - top,
  };
}
