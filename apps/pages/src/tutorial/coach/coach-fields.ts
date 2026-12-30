import { isPointable } from "@opensesame/app-core/tutorial/registry/visible-target.js";
import { searchInCommandBar } from "../../lib/command-bar/focus.js";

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
