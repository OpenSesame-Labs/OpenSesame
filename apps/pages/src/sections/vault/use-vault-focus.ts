import {
  recoveryQuestionOpen,
  subscribeRecoveryOffer,
} from "@opensesame/app-core/lib/vault/pending-import.js";
import { type RefObject, useEffect, useSyncExternalStore } from "react";
import { useLocation } from "react-router";
import { firstControl, keyboardIsIdle, landFocus } from "../../lib/focus.js";

type Panes = {
  tree: RefObject<HTMLElement | null>;
  list: RefObject<HTMLElement | null>;
  detail: RefObject<HTMLElement | null>;
  newItem: RefObject<HTMLElement | null>;
};

const hidden = (pane: HTMLElement) => getComputedStyle(pane).display === "none";

/**
 * Every navigation into or within the vault — an unlock, `g v`, Back from an
 * item, from settings, from an editor — lands the keyboard where the cursor
 * is: the tree, or the "New item" link of an empty vault. It yields to a
 * caret something else already placed (an editor's first field), and on a
 * phone, where only one pane is on screen, it follows the visible pane: a
 * hidden tree cannot hold focus, and a Back that hides the detail must hand
 * the keyboard back to the list rather than leave it on `<body>`. The phone's
 * first pane is the section tree, and with it on screen the keyboard belongs
 * there, not on a buffer nobody can see.
 */
function focusTree(pane: HTMLElement, tree: HTMLElement, idle: boolean) {
  const active = document.activeElement;
  if (!idle && (!active || pane.contains(active))) return;
  if (!landFocus(tree)) return;
  // A live session banner and the first-run actions can change height as
  // the vault opens. Keep the navigation cursor visible without moving
  // focus to an action or scrolling the rest of the document.
  const reveal = () => {
    if (document.activeElement !== tree) return;
    const bounds = pane.getBoundingClientRect();
    // Reveal the full keyboard focus ring when it fits. On a touch arrival
    // there is no ring, and scrolling to the last filter can hide the first
    // action even though the active row is already visible.
    const target =
      tree.matches(":focus-visible") && tree.clientHeight <= pane.clientHeight
        ? tree
        : (tree.querySelector('[aria-selected="true"]') ?? tree);
    const rect = target.getBoundingClientRect();
    if (rect.top < bounds.top) pane.scrollTop += rect.top - bounds.top;
    else if (rect.bottom > bounds.bottom)
      pane.scrollTop += Math.ceil(rect.bottom - bounds.bottom);
  };
  reveal();
  if (globalThis.ResizeObserver === undefined) return;
  const observer = new ResizeObserver(reveal);
  observer.observe(pane);
  observer.observe(tree);
  if (tree.previousElementSibling)
    observer.observe(tree.previousElementSibling);
  return () => observer.disconnect();
}

/** The keyboard is on a pane this arrival just hid, where nothing can hold it. */
function stranded(active: Element | null, ...panes: (HTMLElement | null)[]) {
  return panes.some(
    (pane) => pane && active !== null && hidden(pane) && pane.contains(active),
  );
}

function focusList(panes: Panes, list: HTMLElement, detail: HTMLElement) {
  const active = document.activeElement;
  const left = stranded(active, detail, panes.tree.current);
  if (!keyboardIsIdle() && !left) return;
  if (landFocus(list.querySelector('[role="tree"]:not([hidden])'))) return;
  if (!landFocus(panes.newItem.current)) landFocus(firstControl(list));
}

export function useVaultFocus(panes: Panes) {
  const { key } = useLocation();
  // A new vault opens under its recovery-key sheet, which takes the arrival's
  // focus. Answering it is the arrival (ADR 0232).
  const covered = useSyncExternalStore(
    subscribeRecoveryOffer,
    recoveryQuestionOpen,
    () => false,
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: location.key is the navigation itself, and the sheet's answer is one too — the effect re-runs per arrival, and reads the panes at that moment
  useEffect(() => {
    const list = panes.list.current;
    const detail = panes.detail.current;
    if (!list || !detail) return;
    // A dialog already holds the caret — the tutorial card is one, and the
    // step that navigated here is the reason this arrival happened. The page
    // yields to it as it yields to an editor's first field.
    if (document.activeElement?.closest('[role="dialog"]')) return;
    const treePane = panes.tree.current;
    const tree = treePane?.querySelector<HTMLElement>('[role="tree"]');
    if (tree && treePane && !hidden(treePane)) {
      return focusTree(treePane, tree, keyboardIsIdle());
    }
    if (!hidden(list)) return focusList(panes, list, detail);
    const active = document.activeElement;
    if (keyboardIsIdle() || (active !== null && list.contains(active))) {
      landFocus(detail);
    }
  }, [key, covered]);
}
