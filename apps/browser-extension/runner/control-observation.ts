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
