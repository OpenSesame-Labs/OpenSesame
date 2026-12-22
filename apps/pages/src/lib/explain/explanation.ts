/**
 * What a control is, in a sentence, for whoever asks.
 *
 * Every control can be asked "what is this?" the same way (ADR 0229): the
 * `K` key on whatever holds the cursor, `Explain` in its context menu, or
 * a long press that opens that menu under a finger. The answer comes from
 * the control itself, never from a parallel list kept somewhere else:
 *
 * 1. `data-explain` on the control (or an ancestor), the authored sentence;
 * 2. its `aria-description` or `title`, when those say more than its name;
 * 3. what its role already tells a screen reader — a directory opens, a link
 *    goes somewhere, a switch flips — so nothing is left unexplainable.
 *
 * The subject is the control's accessible name: `aria-label`, `title`, then
 * its own text. Reading is all this does; the explanation acts on nothing.
 */

export type Explanation = Readonly<{
  /** What the control is called, as a screen reader names it. */
  subject: string;
  /** The sentence about it. */
  text: string;
  /** The keys that reach it, when it says (`aria-keyshortcuts`). */
  keys?: string;
}>;

/** Anything a person can point at and act on, or that says what it is. */
const EXPLAINABLE = [
  "[data-explain]",
  '[role="treeitem"]',
  '[role="tab"]',
  '[role="menuitem"]',
  '[role="menuitemcheckbox"]',
  '[role="switch"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="option"]',
  '[role="button"]',
  '[role="link"]',
  "a[href]",
  "button",
  "input",
  "select",
  "textarea",
  "summary",
].join(", ");

/** Where an ask about `from` lands: the nearest control around it. */
export function explainTarget(from: Element | null): HTMLElement | null {
  if (!from) return null;
  // Asking inside the explanation, or a menu, is not about the page.
  if (from.closest(".explain-card, .ctxmenu, .ctxmenu-layer")) return null;
  const at = from.closest<HTMLElement>(EXPLAINABLE);
  return at?.isConnected ? at : null;
}

/** The control's accessible name, close to how a screen reader reads it. */
export function subjectOf(element: HTMLElement): string {
  const labelled = element.getAttribute("aria-labelledby");
  if (labelled) {
    const text = labelled
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent?.trim() ?? "")
      .filter(Boolean)
      .join(" ");
    if (text) return text;
  }
  const named =
    element.getAttribute("aria-label") ??
    element.getAttribute("title") ??
    (element instanceof HTMLInputElement
      ? element.labels?.[0]?.textContent
      : null) ??
    element.textContent;
  return squash(named ?? "") || roleWord(element);
}

/** What the explanation says about `element`: authored, or from its role. */
export function explanationFor(element: HTMLElement): Explanation {
  const subject = subjectOf(element);
  const keys = element.getAttribute("aria-keyshortcuts") ?? undefined;
  const authored = element
    .closest<HTMLElement>("[data-explain]")
    ?.dataset.explain?.trim();
  const described = squash(element.getAttribute("aria-description") ?? "");
  if (authored) {
    // A row's key ("Press g then v") still belongs with what it is.
    const more =
      described && !authored.includes(described) ? sentence(described) : "";
    return { subject, text: [authored, more].filter(Boolean).join(" "), keys };
  }
  const said = [
    element.getAttribute("aria-description"),
    element.getAttribute("title"),
  ]
    .map((part) => squash(part ?? ""))
    .filter((part) => part && !same(part, subject));
  const fromRole = roleSentence(element, subject);
  const text = [fromRole, ...said.map(sentence)].filter(Boolean).join(" ");
  return { subject, text, keys };
}

type RoleSentence = (name: string, element: HTMLElement) => string;

function treeitemSentence(name: string, element: HTMLElement): string {
  const expanded = element.getAttribute("aria-expanded");
  if (expanded === "true")
    return `${name} is an open directory. Left arrow closes it.`;
  if (expanded === "false")
    return `${name} is a directory. Right arrow opens it; Enter goes there.`;
  return `Enter opens ${name}.`;
}

function buttonSentence(name: string, element: HTMLElement): string {
  const expanded = element.getAttribute("aria-expanded");
  if (expanded === null) return `${name}.`;
  return `${name} ${expanded === "true" ? "is open" : "opens more"}.`;
}

const toggleSentence: RoleSentence = (name, element) =>
  `${name} is ${checkedWord(element)}. Space changes it.`;
const choiceSentence: RoleSentence = (name) => `One choice: ${name}.`;

/** What each role already promises, as a sentence a person can act on. */
const ROLE_SENTENCES = new Map<string, RoleSentence>([
  ["treeitem", treeitemSentence],
  ["switch", toggleSentence],
  ["checkbox", toggleSentence],
  ["radio", choiceSentence],
  ["option", choiceSentence],
  ["tab", (name) => `A tab. Selecting it shows ${name}.`],
  ["link", (name) => `Opens ${name}.`],
  ["textbox", (name) => `A field for ${name}.`],
  ["combobox", (name) => `Choose ${name}.`],
  ["button", buttonSentence],
]);

function roleSentence(element: HTMLElement, subject: string): string {
  const role = element.getAttribute("role") ?? implicitRole(element);
  const name = subject || "This";
  const sentence = ROLE_SENTENCES.get(role);
  return sentence ? sentence(name, element) : `${name}.`;
}

function implicitRole(element: HTMLElement): string {
  const tag = element.tagName.toLowerCase();
  if (tag === "a") return "link";
  if (tag === "button" || tag === "summary") return "button";
  if (tag === "select") return "combobox";
  if (tag === "textarea") return "textbox";
  if (element instanceof HTMLInputElement) {
    if (element.type === "checkbox") return "checkbox";
    if (element.type === "radio") return "radio";
    if (["button", "submit", "reset"].includes(element.type)) return "button";
    return "textbox";
  }
  return "";
}

function checkedWord(element: HTMLElement): string {
  const state =
    element.getAttribute("aria-checked") ??
    (element instanceof HTMLInputElement ? String(element.checked) : "false");
  return state === "true" ? "on" : "off";
}

function roleWord(element: HTMLElement): string {
  const role = element.getAttribute("role") ?? implicitRole(element);
  return role ? `This ${role}` : "This";
}

/** A fragment like "Press g then v" read as a sentence. */
function sentence(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

function squash(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function same(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

/** The one explanation on screen, beside the control it is about. */
export type OpenExplanation = Explanation &
  Readonly<{
    anchor: HTMLElement;
    /** Bumped per ask, so asking twice about one control redraws it. */
    seq: number;
  }>;

let open: OpenExplanation | null = null;
let seq = 0;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function explanationSnapshot(): OpenExplanation | null {
  return open;
}

export function subscribeExplanation(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Explain whatever `from` is inside of. Returns false, drawing nothing, when
 * it is inside no control (plain text, empty page).
 */
export function explain(from: Element | null): boolean {
  const anchor = explainTarget(from);
  if (!anchor) return false;
  seq += 1;
  open = { ...explanationFor(anchor), anchor, seq };
  emit();
  return true;
}

/** Explain what holds the cursor: a tree's current row, or the focus. */
export function explainFocused(): boolean {
  return explain(focusedControl());
}

/** Put the explanation away; true when one was showing. */
export function closeExplanation(): boolean {
  if (!open) return false;
  open = null;
  emit();
  return true;
}

/** What a key press is about: the row a tree's cursor is on, or the focus. */
export function focusedControl(): Element | null {
  const focused = document.activeElement;
  const row = focused?.getAttribute("aria-activedescendant");
  return (row ? document.getElementById(row) : null) ?? focused;
}
