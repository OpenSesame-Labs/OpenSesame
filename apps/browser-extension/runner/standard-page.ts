// Pure page boundary. These functions run in the extension's isolated world.
// They cannot capture helpers or return input values to the worker.
export type StandardField = {
  kind: string;
  label: string;
  autocomplete: string;
  filled: boolean;
  disabled: boolean;
};
export type FormTask = "change" | "login";
export type FormAction = {
  index: number;
  expected: StandardField[];
} & (
  | { type: "fill"; value: string }
  | { type: "click"; candidate: string; username?: string }
  | { type: "check"; value: string }
);
export type Observation = StandardField[] | "wait" | "stop" | "ok";

type Control = HTMLButtonElement | HTMLInputElement;
type FormReader = (
  url: string,
  task: FormTask,
) =>
  | { form: HTMLFormElement; nodes: Control[]; fields: StandardField[] }
  | "wait"
  | "stop";

declare global {
  interface Window {
    /** Set by `pfFormReader`, in the extension's isolated world only. */
    opensesameForm?: FormReader;
  }
}

/** Inject before every `pfStandard`: a page without it is not read or changed. */
export function pfFormReader(): void {
  const onlyForm = (url: string) => {
    const forms = Array.from(document.forms).filter((form) =>
      Array.from(form.elements).some(
        (el) => el instanceof HTMLInputElement && el.type === "password",
      ),
    );
    if (!forms.length) return "wait";
    const form = forms[0];
    return forms.length === 1 &&
      form instanceof HTMLFormElement &&
      form.method === "post" &&
      !form.target &&
      // Named controls can shadow form.action. Read the browser's resolved
      // destination directly, including any document base URL.
      Object.getOwnPropertyDescriptor(
        HTMLFormElement.prototype,
        "action",
      )?.get?.call(form) === url &&
      !document.body.innerText.match(
        /\b(captcha|passkey|one.time code|verification code)\b/i,
      )
      ? form
      : "stop";
  };
  const labelOf = (field: Control) => {
    const labelledBy = field
      .getAttribute("aria-labelledby")
      ?.trim()
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent ?? "")
      .join(" ")
      .trim();
    return (
      labelledBy ||
      field.getAttribute("aria-label") ||
      field.labels?.[0]?.textContent ||
      (field instanceof HTMLInputElement
        ? field.placeholder
        : field.textContent) ||
      ""
    ).trim();
  };
  const known = (form: HTMLFormElement, field: Control, label: string) =>
    field.form === form &&
    form.contains(field) &&
    !field.matches("[formaction],[formtarget],[formmethod]") &&
    label.length > 0 &&
    label.length <= 200;
  const visible = (field: Control) =>
    field.getClientRects().length > 0 &&
    field.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
    getComputedStyle(field).visibility === "visible" &&
    !field.closest("[inert],[hidden],[aria-hidden=true]");
  const expected = (field: Control, task: FormTask) => {
    if (field instanceof HTMLButtonElement) return field.type === "submit";
    if (field.readOnly) return false;
    if (field.type === "password")
      return (
        field.autocomplete ===
        (task === "login" ? "current-password" : "new-password")
      );
    return (
      task === "login" &&
      ["email", "text"].includes(field.type) &&
      field.autocomplete === "username"
    );
  };
  const describe = (field: Control, label: string): StandardField => {
    const input = field instanceof HTMLInputElement;
    return {
      kind: input ? field.type : "button",
      label,
      autocomplete: input ? field.autocomplete : "",
      filled: input && field.value.length > 0,
      disabled: field.matches(':disabled,[aria-disabled="true"]'),
    };
  };
  window.opensesameForm = (url, task) => {
    if (document.URL !== url || window.top !== window) return "stop";
    const form = onlyForm(url);
    if (!(form instanceof HTMLFormElement)) return form;
    const nodes: Control[] = [];
    const fields: StandardField[] = [];
    for (const field of Array.from(form.elements)) {
      if (field.matches("fieldset,input[type=hidden]")) continue;
      if (
        !(field instanceof HTMLInputElement) &&
        !(field instanceof HTMLButtonElement)
      )
        return "stop";
      const label = labelOf(field);
      if (!known(form, field, label)) return "stop";
      const helper = /^(?:help|show password|hide password)$/i.test(label);
      if (field.type === "button" && helper) continue;
      if (!visible(field) || !expected(field, task)) return "stop";
      nodes.push(field);
      fields.push(describe(field, label));
    }
    return { form, nodes, fields };
  };
}

export function pfStandard(
  url: string,
  task: FormTask,
  action?: FormAction,
): Observation {
  // The document can be replaced after the reader is injected. Nothing has been
  // read or pressed then, so the caller may look again.
  const read = window.opensesameForm?.(url, task) ?? "wait";
  if (read === "stop" || read === "wait") return read;
  const { form, nodes, fields } = read;
  const inputs = fields.filter((f) => f.kind !== "button");
  const complete = () => {
    const passwords = inputs.filter((f) => f.kind === "password").length;
    if (fields.length - inputs.length !== 1) return false;
    return task === "login"
      ? inputs.length === 2 && passwords === 1
      : passwords === 1 || passwords === 2;
  };
  if (!complete()) return "stop";
  if (inputs.some((f) => f.disabled)) return "wait";
  if (!action) return fields;
  const same = (f: StandardField, other?: StandardField) =>
    other?.kind === f.kind &&
    other.autocomplete === f.autocomplete &&
    other.label === f.label &&
    other.filled === f.filled &&
    other.disabled === f.disabled;
  const holds = (value: (input: HTMLInputElement) => string | undefined) =>
    nodes.every(
      (n) => !(n instanceof HTMLInputElement) || n.value === value(n),
    );
  const click = (el: Control, candidate: string, username?: string) => {
    if (
      !(el instanceof HTMLButtonElement) ||
      fields.some((f) => f.disabled || (f.kind !== "button" && !f.filled)) ||
      !form.checkValidity() ||
      !holds((input) => (input.type === "password" ? candidate : username))
    )
      return "stop";
    if (task === "login") {
      // A symbol on this isolated-world wrapper cannot mark a replacement
      // form, even if it uses identical markup. Never persist page content.
      Object.defineProperty(el, Symbol.for("opensesame.pendingLogin"), {
        configurable: true,
        value: true,
      });
    }
    el.click();
    return "ok";
  };
  const fill = (el: Control, value: string) => {
    if (!(el instanceof HTMLInputElement) || el.value || !value) return "stop";
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    if (!setter) return "stop";
    setter.call(el, value);
    el.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        composed: true,
        inputType: "insertText",
      }),
    );
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return el.value === value ? "ok" : "stop";
  };
  // Use the rendered layout in the same isolated document as the write.
  // An overlay or a clipped control is a reason to stop. No screenshot or
  // pixels from another tab ever leave the page.
  const reachable = (el: Control) => {
    el.scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior: "instant",
    });
    const rect = el.getBoundingClientRect();
    const hit = document.elementFromPoint(
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
    );
    return !!hit && el.contains(hit) && el.isConnected && el.form === form;
  };
  const unchanged = (seen: StandardField[]) =>
    fields.length === seen.length && fields.every((f, i) => same(f, seen[i]));
  const el = nodes[action.index];
  if (!el || !unchanged(action.expected)) return "stop";
  if (action.type === "check")
    return task === "change" && holds(() => action.value) ? "ok" : "stop";
  if (!reachable(el)) return "stop";
  if (action.type === "click")
    return click(el, action.candidate, action.username);
  return fill(el, action.value);
}

export function pfAccount(url: string, username: string) {
  if (document.URL !== url || document.readyState !== "complete") return false;
  const visible = document.body.innerText;
  return (
    !!username &&
    Array.from(document.querySelectorAll("body *")).some((node) => {
      if (
        !(node instanceof HTMLElement) ||
        !node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
      )
        return false;
      // A rendered identifier may span inline markup. innerText alone
      // includes transparent descendants, so require visible fragments.
      const joined = () =>
        node.childElementCount > 0 &&
        node.innerText.trim() === username &&
        Array.from(node.querySelectorAll("*")).every(
          (child) =>
            child instanceof HTMLElement &&
            child.checkVisibility({
              checkOpacity: true,
              checkVisibilityCSS: true,
            }) &&
            child.getClientRects().length > 0,
        );
      const identity =
        node.getAttribute("aria-label")?.trim() === username ||
        Array.from(node.childNodes).some(
          (n) =>
            n.nodeType === Node.TEXT_NODE &&
            n.textContent?.trim().split(/\s+/).includes(username),
        ) ||
        joined();
      return identity && node.getClientRects().length > 0;
    }) &&
    Array.from(document.querySelectorAll("button,a[href]")).some(
      (node) =>
        node instanceof HTMLElement &&
        node.getClientRects().length > 0 &&
        getComputedStyle(node).visibility === "visible" &&
        node.checkVisibility({
          checkOpacity: true,
          checkVisibilityCSS: true,
        }) &&
        /^(sign out|log out|logout|cerrar sesión|se déconnecter|abmelden)$/i.test(
          (node.getAttribute("aria-label") || node.innerText).trim(),
        ),
    ) &&
    !document.querySelector(
      "input[type=password],input[autocomplete=one-time-code],[aria-busy=true]",
    ) &&
    !Array.from(document.querySelectorAll('[role="alert"]')).some(
      (alert) =>
        alert instanceof HTMLElement &&
        alert.checkVisibility({
          checkOpacity: true,
          checkVisibilityCSS: true,
        }) &&
        !!(alert.innerText.trim() || alert.getAttribute("aria-label")?.trim()),
    ) &&
    !/\b(captcha|verification code|passkey)\b/i.test(visible)
  );
}
