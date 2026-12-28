/**
 * The functions the runner injects into the page it is driving, one per verb.
 *
 * `scripting.executeScript({ func })` serializes a function's source and runs
 * it in the page, so **each function here is self-contained**: it reaches for
 * nothing outside its own body — no import, no module-level helper, no
 * closure. They are written against the page's `document` global, which is
 * what lets a test run the very same functions against a jsdom document.
 *
 * They run in the extension's isolated world, never the page's, so page script
 * cannot call them or replace what they call. The one thing that crosses in is
 * the value `pfFill` writes — which is what filling a field is. Nothing a
 * function returns is a field's value: a verdict, a count, a layout signature
 * or markup with every value stripped.
 */

export type PageVerdict = "ok" | "timeout" | "invalid";

/** Wait for `selector` to match something, up to `timeoutMs`. */
export function pfWaitFor(
  selector: string,
  timeoutMs: number,
  expectedOrigin: string,
  enabled = false,
): Promise<PageVerdict> {
  if (document.defaultView?.location.origin !== expectedOrigin) {
    return Promise.reject(new Error("off_origin"));
  }
  return new Promise((resolve) => {
    const present = (): boolean | null => {
      try {
        const node = document.querySelector(selector);
        return (
          node !== null &&
          (!enabled ||
            !node.matches(':disabled,[aria-disabled="true"],[readonly]'))
        );
      } catch {
        return null;
      }
    };
    const first = present();
    if (first === null) {
      resolve("invalid");
      return;
    }
    if (first) {
      resolve("ok");
      return;
    }
    const finish = (verdict: PageVerdict) => {
      observer.disconnect();
      clearTimeout(timer);
      resolve(verdict);
    };
    const observer = new MutationObserver(() => {
      if (present()) finish("ok");
    });
    const timer = setTimeout(() => finish("timeout"), timeoutMs);
    observer.observe(document, {
      childList: true,
      subtree: true,
      attributes: true,
    });
  });
}

/** Write `value` into the text field at `selector`, as a person typing would. */
export function pfFill(
  selector: string,
  value: string,
  expectedOrigin: string,
  expected?: { kind: string; label: string; autocomplete?: string },
): "ok" | "no_such_field" | "invalid" | "off_origin" {
  const win = document.defaultView;
  if (!win) return "no_such_field";
  // This runs in the destination document, after executeScript has selected
  // it. A background tab check alone can race a navigation to another origin,
  // so the origin is checked before the document is read.
  if (win.location.origin !== expectedOrigin) return "off_origin";
  let element: Element | null;
  try {
    element = document.querySelector(selector);
  } catch {
    return "invalid";
  }
  if (!element) return "no_such_field";
  const field =
    element instanceof win.HTMLInputElement ||
    element instanceof win.HTMLTextAreaElement
      ? element
      : null;
  if (!field) return "no_such_field";
  if (expected) {
    if (
      element?.matches(
        ":disabled,[aria-disabled=true],[readonly],[autocomplete=one-time-code]",
      )
    )
      return "invalid";
    const label =
      field.getAttribute("aria-label") ||
      field.labels?.[0]?.textContent ||
      field.placeholder ||
      field.name ||
      field.id;
    if (
      document.querySelectorAll(selector).length !== 1 ||
      field.type !== expected.kind ||
      (expected.autocomplete !== undefined &&
        field.autocomplete !== expected.autocomplete) ||
      label.trim() !== expected.label
    )
      return "invalid";
  }
  const fillable = (): boolean => {
    const kind =
      field instanceof win.HTMLInputElement
        ? (field.type || "text").toLowerCase()
        : "textarea";
    const kinds = [
      "text",
      "password",
      "email",
      "tel",
      "search",
      "url",
      "textarea",
    ];
    if (!kinds.includes(kind) || field.disabled || field.readOnly) return false;
    const style = win.getComputedStyle(field);
    return style.display !== "none" && style.visibility !== "hidden";
  };
  if (!fillable()) return "no_such_field";
  field.focus();
  // Focus can synchronously invoke page handlers that move or detach a field.
  const leftAuthorizedPage = () =>
    win.location.origin !== expectedOrigin ||
    field.ownerDocument !== document ||
    !field.isConnected;
  if (leftAuthorizedPage()) {
    throw new Error("off_origin");
  }
  if (!fillable()) return "no_such_field";
  // The prototype's setter, so a framework that wraps `value` still hears it.
  const proto =
    field instanceof win.HTMLInputElement
      ? win.HTMLInputElement.prototype
      : win.HTMLTextAreaElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) setter.call(field, value);
  else field.value = value;
  field.dispatchEvent(new win.Event("input", { bubbles: true }));
  field.dispatchEvent(new win.Event("change", { bubbles: true }));
  return "ok";
}

/**
 * Whether the field at `selector` holds `expected`. Answered here, where both
 * are known, so the page's value is compared and never returned.
 */
export function pfPresence(
  selector: string,
  expected: string,
  expectedOrigin: string,
): "present" | "absent" | "mismatch" | "invalid" {
  const win = document.defaultView;
  if (!win) return "absent";
  if (win.location.origin !== expectedOrigin) throw new Error("off_origin");
  let element: Element | null;
  try {
    element = document.querySelector(selector);
  } catch {
    return "invalid";
  }
  if (!element) return "absent";
  const field =
    element instanceof win.HTMLInputElement ||
    element instanceof win.HTMLTextAreaElement
      ? element
      : null;
  if (!field || field.value === "") return "absent";
  return field.value === expected ? "present" : "mismatch";
}

/** Never read an input value into a model observation. */
export function pfControl(
  selector: string,
  expectedOrigin: string,
  login?: string[],
) {
  if (document.defaultView?.location.origin !== expectedOrigin) return null;
  const elements = document.querySelectorAll(selector);
  const el = elements[0];
  if (
    elements.length !== 1 ||
    !el ||
    el.matches("[autocomplete=one-time-code],[readonly]") ||
    (el.matches(':disabled,[aria-disabled="true"]') && !el.matches("button"))
  )
    return null;
  const win = document.defaultView;
  if (!win) return null;
  if (
    el instanceof win.HTMLInputElement &&
    ["email", "text", "password"].includes(el.type)
  ) {
    const label =
      el.getAttribute("aria-label") ||
      el.labels?.[0]?.textContent ||
      el.placeholder ||
      el.name ||
      el.id;
    return { kind: el.type, label: label.trim().slice(0, 201) };
  }
  if (!el.matches('button,[role="button"]')) return null;
  const label = (el.getAttribute("aria-label") ?? el.textContent ?? "")
    .trim()
    .slice(0, 201);
  const button = { kind: "button", label };
  if (!login || !/^continue$/i.test(label)) return button;
  // Only the exact saved two-field, same-page POST profile can disambiguate
  // "Continue". Never guess from a generic button on another form.
  if (
    !(el instanceof win.HTMLButtonElement) ||
    el.type !== "submit" ||
    !el.form ||
    el.matches("[formaction],[formmethod],[formtarget]")
  )
    return null;
  const form = el.form;
  if (form.method !== "post" || form.action !== document.URL || form.target)
    return null;
  const [user, password] = login;
  if (!user || !password) return null;
  const users = document.querySelectorAll(user);
  const passwords = document.querySelectorAll(password);
  const u = users[0];
  const p = passwords[0];
  if (
    users.length !== 1 ||
    passwords.length !== 1 ||
    !(u instanceof win.HTMLInputElement) ||
    !(p instanceof win.HTMLInputElement) ||
    u.form !== form ||
    p.form !== form ||
    !["email", "text"].includes(u.type) ||
    p.type !== "password" ||
    u.autocomplete !== "username" ||
    p.autocomplete !== "current-password"
  )
    return null;
  for (const node of Array.from(form.elements)) {
    if (
      node === u ||
      node === p ||
      node === el ||
      node.matches("fieldset,input[type=hidden]")
    )
      continue;
    // Presentation-only helpers cannot submit the form. A second submit,
    // additional input, or a button that can redirect still blocks inference.
    if (
      node instanceof win.HTMLButtonElement &&
      node.type === "button" &&
      !node.matches("[formaction],[formmethod],[formtarget]") &&
      (node.disabled ||
        /^(?:help|(?:show|hide) password)$/i.test(
          (node.getAttribute("aria-label") ?? node.textContent ?? "").trim(),
        ))
    )
      continue;
    return null;
  }
  return { ...button, loginSubmit: true };
}

export function pfSubmit(
  selector: string,
  expectedOrigin: string,
  expectedLabel?: string,
): "ok" | "no_such_element" | "invalid" | "off_origin" {
  const win = document.defaultView;
  if (!win) return "no_such_element";
  if (win.location.origin !== expectedOrigin) return "off_origin";
  let element: Element | null;
  try {
    element = document.querySelector(selector);
  } catch {
    return "invalid";
  }
  if (!element || !(element instanceof win.HTMLElement)) {
    return "no_such_element";
  }
  if (
    expectedLabel !== undefined &&
    (document.querySelectorAll(selector).length !== 1 ||
      element.matches(':disabled,[aria-disabled="true"]') ||
      !element.matches(
        'button:not(:disabled),[role="button"]:not([aria-disabled="true"])',
      ) ||
      (
        element.getAttribute("aria-label") ??
        element.textContent ??
        ""
      ).trim() !== expectedLabel)
  )
    return "invalid";
  if (element instanceof win.HTMLFormElement) element.requestSubmit();
  else element.click();
  return "ok";
}

/**
 * A layout signature: the document's and viewport's size and every form
 * control's box. Two reads that differ were taken under different layouts,
 * which is what a frame's mask epoch has to notice.
 */
export function pfLayout(expectedOrigin: string): string {
  const win = document.defaultView;
  // A document with no window has no origin to check, so it is refused too.
  if (!win || win.location.origin !== expectedOrigin)
    throw new Error("off_origin");
  const root = document.documentElement;
  const boxes: string[] = [];
  const controls = document.querySelectorAll("input,textarea,select,iframe");
  for (const control of Array.from(controls).slice(0, 200)) {
    const rect = control.getBoundingClientRect();
    boxes.push(
      [rect.left, rect.top, rect.width, rect.height]
        .map((n) => Math.round(n))
        .join(","),
    );
  }
  return [
    `${root.scrollWidth}x${root.scrollHeight}`,
    `${win.innerWidth}x${win.innerHeight}`,
    String(controls.length),
    boxes.join(";"),
  ].join("|");
}

/**
 * The page's markup with every value gone: scripts, styles and comments
 * removed, the value of every field blanked, and each node `strip` names
 * emptied. The live `value` property never reaches markup, and the attribute is
 * removed as well, so a value set either way is gone.
 */
export function pfReadDom(strip: string[], expectedOrigin: string): string {
  if (document.defaultView?.location.origin !== expectedOrigin) {
    throw new Error("off_origin");
  }
  // SAFETY: a deep clone of the document element is structurally an Element.
  const root = document.documentElement.cloneNode(true) as Element;
  for (const node of Array.from(
    root.querySelectorAll("script,style,noscript,template,link"),
  )) {
    node.remove();
  }
  const comments = document.createTreeWalker(root, 128);
  const found: Node[] = [];
  while (comments.nextNode()) found.push(comments.currentNode);
  for (const comment of found) comment.parentNode?.removeChild(comment);
  const keepsValue = [
    "button",
    "submit",
    "reset",
    "image",
    "checkbox",
    "radio",
  ];
  for (const field of Array.from(root.querySelectorAll("input,textarea"))) {
    const kind = (field.getAttribute("type") ?? "text").toLowerCase();
    if (field.tagName === "TEXTAREA") field.textContent = "";
    else if (!keepsValue.includes(kind)) field.removeAttribute("value");
  }
  for (const selector of strip) {
    let nodes: Element[] = [];
    try {
      nodes = Array.from(root.querySelectorAll(selector));
    } catch {
      continue;
    }
    for (const node of nodes) {
      node.removeAttribute("value");
      node.textContent = "";
    }
  }
  return root.outerHTML.slice(0, 200_000);
}

/**
 * Cover each selector's boxes with an opaque overlay, and count the selectors
 * that matched something. A selector that matched nothing is not counted:
 * the count is what the Host compares with what it asked to have covered.
 */
export function pfMask(selectors: string[], expectedOrigin: string): number {
  if (document.defaultView?.location.origin !== expectedOrigin) {
    throw new Error("off_origin");
  }
  let covered = 0;
  for (const selector of selectors) {
    let nodes: Element[] = [];
    try {
      nodes = Array.from(document.querySelectorAll(selector));
    } catch {
      continue;
    }
    if (nodes.length === 0) continue;
    for (const node of nodes) {
      const rect = node.getBoundingClientRect();
      const cover = document.createElement("div");
      cover.setAttribute("data-opensesame-mask", "");
      cover.setAttribute(
        "style",
        [
          "position:fixed",
          `left:${rect.left}px`,
          `top:${rect.top}px`,
          `width:${rect.width}px`,
          `height:${rect.height}px`,
          "background:#000",
          "z-index:2147483647",
          "pointer-events:none",
        ].join(";"),
      );
      document.documentElement.appendChild(cover);
    }
    covered += 1;
  }
  return covered;
}

/** Take the overlays down. */
export function pfUnmask(expectedOrigin: string): number {
  if (document.defaultView?.location.origin !== expectedOrigin) {
    throw new Error("off_origin");
  }
  const covers = Array.from(
    document.querySelectorAll("[data-opensesame-mask]"),
  );
  for (const cover of covers) cover.remove();
  return covers.length;
}

// Serialized into the isolated world. Only non-secret control metadata and
// presence bits leave the page. The approved index is used after inference.
export function pfBoard(selector: string, expectedOrigin: string) {
  if (document.defaultView?.location.origin !== expectedOrigin) return null;
  const approved = document.querySelectorAll(selector);
  if (approved.length !== 1) return null;
  const nodes = Array.from(
    document.querySelectorAll("input:not([type=hidden]),button,[role=button]"),
  ).filter(
    (el) =>
      !el.closest("[hidden],[inert],[aria-hidden=true]") &&
      !el.matches(":disabled,[aria-disabled=true]") &&
      getComputedStyle(el).display !== "none" &&
      getComputedStyle(el).visibility !== "hidden",
  );
  const fields = nodes.map((el) => {
    if (el instanceof HTMLInputElement) {
      const label =
        el.getAttribute("aria-label") ||
        el.labels?.[0]?.textContent ||
        el.placeholder ||
        el.name ||
        el.id;
      return {
        kind: el.autocomplete === "one-time-code" ? "otp" : el.type,
        label: label.trim().slice(0, 201),
        filled: el.value.length > 0,
        autocomplete: el.autocomplete,
      };
    }
    return {
      kind: "button",
      label: (el.getAttribute("aria-label") ?? el.textContent ?? "")
        .trim()
        .slice(0, 201),
      filled: false,
    };
  });
  return { fields, approved: nodes.indexOf(approved.item(0)) };
}
