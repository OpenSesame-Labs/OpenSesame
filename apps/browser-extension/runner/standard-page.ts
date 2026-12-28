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

export type ChangeReceipt = { navigationFrom: number | null };

export function pfStandard(
  url: string,
  task: FormTask,
  action?: FormAction,
): Observation | ChangeReceipt {
  if (document.URL !== url || window.top !== window) return "stop";
  const forms = Array.from(document.forms).filter((form) =>
    Array.from(form.elements).some(
      (el) => el instanceof HTMLInputElement && el.type === "password",
    ),
  );
  if (!forms.length) return "wait";
  const form = forms[0];
  if (
    forms.length !== 1 ||
    !(form instanceof HTMLFormElement) ||
    form.method !== "post" ||
    form.target ||
    // Named controls can shadow form.action. Read the browser's resolved
    // destination directly, including any document base URL.
    Object.getOwnPropertyDescriptor(
      HTMLFormElement.prototype,
      "action",
    )?.get?.call(form) !== url ||
    document.body.innerText.match(
      /\b(captcha|passkey|one.time code|verification code)\b/i,
    )
  )
    return "stop";
  const nodes: (HTMLButtonElement | HTMLInputElement)[] = [];
  const fields: StandardField[] = [];
  for (const field of Array.from(form.elements)) {
    if (field instanceof HTMLFieldSetElement) continue;
    const input = field instanceof HTMLInputElement;
    if (input && field.type === "hidden") continue;
    if (!input && !(field instanceof HTMLButtonElement)) return "stop";
    if (
      field.form !== form ||
      !form.contains(field) ||
      field.hasAttribute("formaction") ||
      field.hasAttribute("formtarget") ||
      field.hasAttribute("formmethod")
    )
      return "stop";
    const labelledBy = field
      .getAttribute("aria-labelledby")
      ?.trim()
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent ?? "")
      .join(" ")
      .trim();
    const label = (
      labelledBy ||
      field.getAttribute("aria-label") ||
      field.labels?.[0]?.textContent ||
      (input ? field.placeholder : field.textContent) ||
      ""
    ).trim();
    if (!label || label.length > 200) return "stop";
    if (
      field.type === "button" &&
      /^(?:help|show password|hide password)$/i.test(label)
    )
      continue;
    if (
      !field.getClientRects().length ||
      !field.checkVisibility({
        checkOpacity: true,
        checkVisibilityCSS: true,
      }) ||
      getComputedStyle(field).visibility !== "visible" ||
      field.closest("[inert],[hidden],[aria-hidden=true]")
    )
      return "stop";
    if (input) {
      if (field.readOnly) return "stop";
      if (field.type === "password") {
        if (
          field.autocomplete !==
          (task === "login" ? "current-password" : "new-password")
        )
          return "stop";
      } else if (
        task !== "login" ||
        !["email", "text"].includes(field.type) ||
        field.autocomplete !== "username"
      )
        return "stop";
    } else if (field.type !== "submit") return "stop";
    nodes.push(field);
    fields.push({
      kind: input ? field.type : "button",
      label,
      autocomplete: input ? field.autocomplete : "",
      filled: input && field.value.length > 0,
      disabled: field.matches(':disabled,[aria-disabled="true"]'),
    });
  }
  const buttons = fields.filter((f) => f.kind === "button");
  const passwords = fields.filter((f) => f.kind === "password");
  if (
    buttons.length !== 1 ||
    !passwords.length ||
    passwords.length > 2 ||
    (task === "login" && (fields.length !== 3 || passwords.length !== 1))
  )
    return "stop";
  if (fields.some((f) => f.kind !== "button" && f.disabled)) return "wait";
  if (!action) return fields;
  const el = nodes[action.index];
  if (
    !el ||
    fields.length !== action.expected.length ||
    fields.some((f, i) => {
      const other = action.expected[i];
      return (
        !other ||
        other.kind !== f.kind ||
        other.autocomplete !== f.autocomplete ||
        other.label !== f.label ||
        other.filled !== f.filled ||
        other.disabled !== f.disabled
      );
    })
  )
    return "stop";
  if (action.type === "check") {
    return task === "change" &&
      nodes.every(
        (n) => !(n instanceof HTMLInputElement) || n.value === action.value,
      )
      ? "ok"
      : "stop";
  }
  // Use the rendered layout in the same isolated document as the write.
  // An overlay or a clipped control is a reason to stop. No screenshot or
  // pixels from another tab ever leave the page.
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
  if (!hit || !el.contains(hit) || !el.isConnected || el.form !== form)
    return "stop";
  if (action.type === "click") {
    if (
      !(el instanceof HTMLButtonElement) ||
      fields.some((f) => f.disabled || (f.kind !== "button" && !f.filled)) ||
      !form.checkValidity() ||
      nodes.some(
        (node) =>
          node instanceof HTMLInputElement &&
          node.value !==
            (node.type === "password" ? action.candidate : action.username),
      )
    )
      return "stop";
    if (task === "login") {
      // A symbol on this isolated-world wrapper cannot mark a replacement
      // form, even if it uses identical markup. Never persist page content.
      Object.defineProperty(el, Symbol.for("opensesame.pendingLogin"), {
        configurable: true,
        value: true,
      });
      el.click();
      return "ok";
    }
    // Dispatch is synchronous. A native form still has a server round trip
    // ahead of it when click() returns. A JS submit can cancel navigation.
    const events: Event[] = [];
    const capture = (event: Event) => events.push(event);
    form.addEventListener("submit", capture, true);
    try {
      el.click();
    } finally {
      form.removeEventListener("submit", capture, true);
    }
    return {
      navigationFrom: events.some((event) => !event.defaultPrevented)
        ? performance.timeOrigin
        : null,
    };
  }
  if (!(el instanceof HTMLInputElement) || el.value || !action.value)
    return "stop";
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  if (!setter) return "stop";
  setter.call(el, action.value);
  el.dispatchEvent(
    new InputEvent("input", {
      bubbles: true,
      composed: true,
      inputType: "insertText",
    }),
  );
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return el.value === action.value ? "ok" : "stop";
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

// Isolated-world read only. Disappearance of the change form permits the
// separate login check. It never establishes that the credential works.
export function pfChangeFinished(origin: string, from: number | null) {
  if (
    window.top !== window ||
    location.origin !== origin ||
    document.readyState !== "complete"
  )
    return false;
  if (from !== null && performance.timeOrigin === from) return false;
  return !document.querySelector(
    'input[type="password"][autocomplete="new-password"],[aria-busy="true"]',
  );
}
