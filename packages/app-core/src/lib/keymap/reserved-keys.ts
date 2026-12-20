/**
 * The keys no binding may take (ADR 0156): the ones that move between
 * controls, open a row's actions, or belong to the browser. Split from
 * `commands.ts`, which re-exports both lists.
 */

/** Fixed keys: Tab, Enter, Escape, F6, counts, and the browser's tab and window keys. */
const reserved = new Map([
  ["Tab", "Next control"],
  ["Shift+Tab", "Previous control"],
  ["Enter", "Open or activate"],
  ["Shift+Enter", "Actions for the row"],
  ["Escape", "Leave the field, then the pane"],
  ["F6", "Other listing"],
  ["Shift+F10", "Actions for the row"],
  ["ContextMenu", "Actions for the row"],
  ["Control+Tab", "The browser's"],
  ["Control+Shift+Tab", "The browser's"],
  ["Control+PageUp", "The browser's"],
  ["Control+PageDown", "The browser's"],
  ["Control+w", "The browser's"],
  ["Control+t", "The browser's"],
  ["Control+T", "The browser's"],
  ["Control+W", "The browser's"],
  ["Control+n", "The browser's"],
  ["Control+N", "The browser's"],
  ["Control+q", "The browser's"],
  ["Control+r", "The browser's"],
  ["F5", "The browser's"],
  ["F11", "The browser's"],
  ["F12", "The browser's"],
]);
for (const digit of "123456789") {
  reserved.set(digit, "Count");
  reserved.set(`Control+${digit}`, "The browser's");
}
export const RESERVED_KEYS: ReadonlyMap<string, string> = reserved;

/** The fixed rows Settings › Keybindings lists under its lock. */
export const FIXED_ROWS: readonly (readonly [keys: string, label: string])[] = [
  ["Tab / Shift+Tab", "Next or previous control"],
  ["Enter", "Open or activate"],
  ["Escape", "Leave the field, then the pane"],
  ["F6", "Other listing"],
  ["Shift+F10 / Shift+Enter / ContextMenu", "Actions for the row"],
  ["1 … 9", "Count before a key"],
];
