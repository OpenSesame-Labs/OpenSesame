import {
  commandPathAuthorized,
  commandSections,
} from "@opensesame/app-core/lib/command-bar/types.js";
import { showKeymapHelp } from "../keymap-help.js";
import { currentVaultTarget } from "../keymap-targets.js";

type ScreenPorts = {
  guide?: () => void;
  base: string;
  navigate: (path: string) => void;
  support: { open: (tab?: "tutorials") => void } | null;
};

const done = { ok: true, message: null };

/** Exact requests run locally through existing shell actions. No control name,
 * query or transcript from this path is sent to the interpreter or Support. */
export function runScreenCommand(text: string, ports: ScreenPorts) {
  const label = text
    .toLowerCase()
    .replace(/[.!?]$/, "")
    .replace(/^\/?(?:open |show |click |press )?/, "");
  if (activeModal()) {
    return (
      focusByLabel(text) ?? {
        ok: false,
        message: "Close the dialog before running a command.",
      }
    );
  }
  if (
    ports.guide &&
    [
      "help",
      "commands",
      "command guide",
      "voice commands",
      "voice control",
      "what can you do",
    ].includes(label)
  ) {
    ports.guide();
    return done;
  }
  if (label === "keyboard shortcuts" || label === "shortcuts") {
    showKeymapHelp();
    return done;
  }
  if (label === "support" || label === "tutorials") {
    if (!ports.support)
      return { ok: false, message: "Support is unavailable on this device." };
    ports.support.open(label === "tutorials" ? "tutorials" : undefined);
    return done;
  }
  return moveItem(label) ?? focusByLabel(text, ports);
}

/** Direct local keyboard / speech command. Never forward a label to a model,
 * synthesize a click, read a field's value or let a query become a selector. */
const CONTROL = [
  "button",
  "a[href]",
  "input:not([type=hidden])",
  "select",
  "textarea",
  "summary",
  "[tabindex]",
  "[contenteditable=true]",
].join(",");

function words(label: string): string {
  return label
    .trim()
    .toLowerCase()
    .replace(/[.!?…]+$/, "")
    .replace(/\s+/g, " ");
}

function available(element: HTMLElement): boolean {
  if (
    element.matches(":disabled") ||
    element.closest(
      '[hidden],[inert],[aria-hidden="true"],[aria-disabled="true"],.command-bar__list',
    )
  )
    return false;
  if (element.checkVisibility) {
    return element.checkVisibility({
      checkOpacity: true,
      checkVisibilityCSS: true,
    });
  }
  // Browsers without checkVisibility, including the DOM test environment.
  for (
    let node: HTMLElement | null = element;
    node;
    node = node.parentElement
  ) {
    const style = getComputedStyle(node);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      style.opacity === "0"
    )
      return false;
  }
  return true;
}

function named(element: HTMLElement, target: string): boolean {
  const refs = element.getAttribute("aria-labelledby")?.split(/\s+/);
  const byId = refs
    ?.map((id) => document.getElementById(id)?.textContent)
    .join(" ");
  const labels = [byId, element.getAttribute("aria-label"), element.title];
  if (
    element instanceof HTMLInputElement ||
    element instanceof HTMLSelectElement ||
    element instanceof HTMLTextAreaElement
  ) {
    for (const label of element.labels ?? []) labels.push(label.textContent);
  } else if (
    element.matches(
      "button, a, summary, [role=button], [role=tab], [role=treeitem], [role=menuitem]",
    )
  ) {
    labels.push(element.innerText ?? element.textContent);
  }
  return labels.some(
    (label) =>
      label &&
      (words(label) === target ||
        words(label.split(" — ")[0] ?? "").replace(/\/$/, "") === target),
  );
}

export function activeModal() {
  const modals = document.querySelectorAll<HTMLElement>(
    "dialog[open], [role=dialog][aria-modal=true], [role=alertdialog][aria-modal=true]",
  );
  return Array.from(modals).filter(available).at(-1);
}

type Navigation = { base: string; navigate: (path: string) => void };

/** Follow authored routes only, under the router's base. External links,
 * forms, sensitive actions and arbitrary parameters stop at focus. */
function followLink(link: HTMLAnchorElement, { base, navigate }: Navigation) {
  if (link.hasAttribute("download") || link.target || link.hash) return false;
  const root = base.endsWith("/") ? base : `${base}/`;
  if (link.origin !== location.origin || !link.pathname.startsWith(root))
    return false;
  const path = `/${link.pathname.slice(root.length)}${link.search}`;
  if (!commandSections().includes(path) || !commandPathAuthorized(path))
    return false;
  navigate(path);
  return true;
}

export function focusByLabel(
  text: string,
  navigation?: Navigation,
): { ok: boolean; message: string | null } | null {
  const request = /^\/?(focus|press|click|choose|select)(?:\s+(.+))?$/i.exec(
    text,
  );
  if (!request) return null;
  const activate = !/^\/?focus\b/i.test(text);
  const target = words(request[2] ?? "");
  if (!target)
    return {
      ok: false,
      message: "Use “focus” followed by the name of a button or field.",
    };
  const scope = activeModal() ?? document;
  const matches = controlsNamed(scope, target);
  if (matches.length > 1)
    return {
      ok: false,
      message: "More than one control has that name. Use Tab to choose.",
    };
  const match = matches[0];
  if (
    activate &&
    scope === document &&
    navigation &&
    match instanceof HTMLAnchorElement &&
    followLink(match, navigation)
  ) {
    return { ok: true, message: null };
  }
  match?.focus();
  if (match && document.activeElement === match)
    return {
      ok: true,
      message: activate
        ? "Control focused. Use its normal shortcut or your device’s voice control to continue."
        : null,
    };
  return {
    ok: false,
    message: "No available control with that name. Check the label or use Tab.",
  };
}

function moveItem(label: string) {
  const motion = /^(first|next|previous|last) item$/.exec(label)?.[1];
  if (
    motion === "first" ||
    motion === "next" ||
    motion === "previous" ||
    motion === "last"
  ) {
    const list = currentVaultTarget();
    if (!list || list.hasRows?.() === false)
      return { ok: false, message: "Open a list with items first." };
    list.focus?.();
    list[motion]();
    return done;
  }
  return null;
}

function controlsNamed(scope: Document | HTMLElement, target: string) {
  return Array.from(scope.querySelectorAll<HTMLElement>(CONTROL)).filter(
    (element) =>
      element instanceof HTMLElement &&
      available(element) &&
      named(element, target),
  );
}
