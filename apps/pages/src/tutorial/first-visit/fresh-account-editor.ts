import { anyDirtyEdit } from "@opensesame/app-core/lib/dirty-edit.js";
import { recoveryQuestionOpen } from "@opensesame/app-core/lib/vault/pending-import.js";

/**
 * The untouched editor for a first account. A fast click can open it before
 * the first tour starts; only the navigation-free editor steps may run then.
 */
export function freshAccountEditor(
  mode: string,
  route: string,
): Element | null {
  if (mode !== "auto" || route !== "/vault/list") return null;
  return document.querySelector('form[data-fresh-account="true"]');
}

/** The editor has closed, or somebody has started to fill it in. */
export function freshEditorTouched(editor: Element): boolean {
  return (
    !editor.isConnected ||
    editor.getAttribute("data-fresh-account") !== "true" ||
    anyDirtyEdit() ||
    recoveryQuestionOpen()
  );
}
