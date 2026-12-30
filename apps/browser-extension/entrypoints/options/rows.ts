import { actionKey } from "../../runner/action-key";
export interface Row {
  key?: string;
  text: string;
  ok?: boolean;
  /** A secondary action on the row: its label and what it does. */
  action?: ["Remove" | "Stop" | "Recover", () => void];
  resolve?: () => void;
}

const actions = new WeakMap<Element, string>();

export function rows(list: HTMLElement, items: Row[]) {
  const document = list.ownerDocument;
  const active = document.activeElement;
  const restore =
    active && list.contains(active) ? actions.get(active) : undefined;
  let replacement: HTMLButtonElement | undefined;
  function remember(button: HTMLButtonElement, key: string, action: string) {
    const id = JSON.stringify([key, action]);
    actions.set(button, id);
    if (id === restore) replacement = button;
  }
  list.replaceChildren(
    ...items.map((item) => {
      const li = document.createElement("li");
      if (item.ok !== undefined) li.dataset.ok = String(item.ok);
      const span = document.createElement("span");
      span.textContent = item.text;
      li.append(span);
      if (item.action) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "secondary";
        actionKey(button, item.action[0]);
        button.addEventListener("click", item.action[1]);
        remember(button, item.key ?? item.text, item.action[0]);
        li.append(button);
      }
      if (item.resolve) {
        const button = document.createElement("button");
        button.type = "button";
        actionKey(button, "I restored access");
        button.addEventListener("click", item.resolve);
        remember(button, item.key ?? item.text, "resolve");
        li.append(button);
      }
      return li;
    }),
  );
  replacement?.focus({ preventScroll: true });
}
