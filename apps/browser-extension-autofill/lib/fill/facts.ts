/**
 * Read the facts `decideFill` rules on from a live document.
 *
 * This is the only fill module that touches the DOM, and it only reads. It
 * measures what a person would see: the focused input (through open shadow
 * roots), its box against the viewport, its opacity multiplied through every
 * ancestor — an `opacity: 0` on `<html>` or a wrapper hides a field just as
 * well as one on the field — and whether the field is what the browser would
 * hit at its own centre, which is how an overlay drawn over it is caught.
 */
import {
  type RootReader,
  flatParent,
  passkeyScope,
  scopeOffersPasskey,
  treeObservable,
} from "./flat-tree";
import type { FieldFacts, FieldKind, PageFacts } from "./guard";

const USERNAME_HINT = /user|login|email|account|identifier/i;

function tokens(value: string | null): string[] {
  return (value ?? "").toLowerCase().split(/\s+/).filter(Boolean);
}

const specialised = new Map<string, FieldKind>([
  ["one-time-code", "one_time_code"],
  ["cc-number", "cc_number"],
  ["cc-name", "cc_name"],
  ["cc-exp", "cc_exp"],
  ["cc-exp-month", "cc_exp_month"],
  ["cc-exp-year", "cc_exp_year"],
  ["cc-csc", "cc_csc"],
]);

function specializedField(type: string, auto: string[]): FieldKind | null {
  const hints = auto.filter(
    (token) => token.startsWith("cc-") || token === "one-time-code",
  );
  if (hints.length) {
    if (
      hints.length !== 1 ||
      auto.some((token) =>
        ["username", "email", "current-password"].includes(token),
      )
    )
      return "other";
    const kind = specialised.get(hints[0] ?? "");
    if (!kind || !["text", "tel", "password", "number", "month"].includes(type))
      return "other";
    if (type === "month" && kind !== "cc_exp") return "other";
    if (kind === "cc_name" && type !== "text") return "other";
    return kind;
  }
  return null;
}

/** What kind of form field `input` is, from its type and autocomplete. */
export function fieldKind(input: HTMLInputElement): FieldKind {
  const type = input.type.toLowerCase();
  const auto = tokens(input.getAttribute("autocomplete"));
  if (auto.includes("new-password")) return "new_password";
  const special = specializedField(type, auto);
  if (special) return special;
  if (type === "password") return "password";
  if (type !== "text" && type !== "email" && type !== "tel") return "other";
  if (auto.includes("username") || auto.includes("email")) return "username";
  if (type === "email") return "username";
  const named = `${input.name} ${input.id}`;
  return USERNAME_HINT.test(named) ? "username" : "other";
}

/** The focused element, following focus into open shadow roots. */
export function focusedInput(doc: Document): HTMLInputElement | null {
  let active = doc.activeElement;
  while (active?.shadowRoot?.activeElement) {
    active = active.shadowRoot.activeElement;
  }
  const view = doc.defaultView;
  return view && active instanceof view.HTMLInputElement ? active : null;
}

/** `filter: opacity(x)` factors, as fractions; `none` is 1. */
function filterOpacity(filter: string): number {
  let factor = 1;
  for (const match of filter.matchAll(/opacity\(\s*([\d.]+)(%?)\s*\)/g)) {
    const value = Number.parseFloat(match[1] ?? "1");
    factor *= match[2] === "%" ? value / 100 : value;
  }
  return factor;
}

/** Opacity as painted: the product over the element and every ancestor. */
export function effectiveOpacity(el: Element, view: Window): number {
  let opacity = 1;
  for (let node: Element | null = el; node; node = flatParent(node)) {
    const style = view.getComputedStyle(node);
    const own = Number.parseFloat(style.opacity);
    opacity *= (Number.isFinite(own) ? own : 1) * filterOpacity(style.filter);
  }
  return opacity;
}

/**
 * Whether the browser's own hit test at the field's centre finds the field,
 * and the tree it is painted in can be read: a field whose slot assignment is
 * hidden behind a closed root may be faded by wrappers no script can see.
 */
function hitsSelf(
  input: HTMLInputElement,
  x: number,
  y: number,
  roots: RootReader | null,
): boolean {
  const root = input.getRootNode();
  const scope =
    root instanceof ShadowRoot || root instanceof Document ? root : null;
  return (
    treeObservable(input, roots) && scope?.elementFromPoint(x, y) === input
  );
}

/**
 * Whether a passkey is offered beside `input`: passkeys come first. The
 * search is its form, else the outermost shadow host it sits under, else its
 * document, and it enters every root below that scope.
 */
export function passkeyOffered(
  input: HTMLInputElement,
  roots: RootReader | null = null,
): boolean {
  if (tokens(input.getAttribute("autocomplete")).includes("webauthn")) {
    return true;
  }
  return scopeOffersPasskey(passkeyScope(input), roots);
}

export function fieldFacts(
  input: HTMLInputElement,
  view: Window,
  roots: RootReader | null = null,
): FieldFacts {
  const box = input.getBoundingClientRect();
  const rect = {
    left: box.left,
    top: box.top,
    width: box.width,
    height: box.height,
  };
  return {
    kind: fieldKind(input),
    rect,
    viewport: { width: view.innerWidth, height: view.innerHeight },
    opacity: effectiveOpacity(input, view),
    visibility: view.getComputedStyle(input).visibility,
    hitSelf: hitsSelf(
      input,
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
      roots,
    ),
    disabled: input.disabled || input.readOnly,
  };
}

/** Everything `decideFill` needs about this frame, read now. */
export function pageFacts(
  view: Window,
  roots: RootReader | null = null,
): PageFacts {
  const input = focusedInput(view.document);
  return {
    isTopFrame: view === view.top,
    origin: view.location.origin,
    passkeyOffered: input ? passkeyOffered(input, roots) : false,
    field: input ? fieldFacts(input, view, roots) : null,
  };
}
