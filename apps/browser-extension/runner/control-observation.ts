/** Never read an input value into a model observation. */
export function pfControl(
  selector: string,
  expectedOrigin: string,
  login?: string[],
) {
  const win = document.defaultView;
  if (win?.location.origin !== expectedOrigin) return null;
  const elements = document.querySelectorAll(selector);
  const el = elements[0];
  if (
    elements.length !== 1 ||
    !el ||
    el.matches("[autocomplete=one-time-code],[readonly]") ||
    (el.matches(':disabled,[aria-disabled="true"]') && !el.matches("button"))
  )
    return null;
  const buttonText = (node: Element) =>
    (node.getAttribute("aria-label") ?? node.textContent ?? "").trim();
  const inputLabel = (input: HTMLInputElement) =>
    input.getAttribute("aria-label") ||
    input.labels?.[0]?.textContent ||
    input.placeholder ||
    input.name ||
    input.id;
  const loginField = (field: string | undefined, form: HTMLFormElement) => {
    const found = field ? document.querySelectorAll(field) : [];
    const input = found[0];
    return found.length === 1 &&
      input instanceof win.HTMLInputElement &&
      input.form === form
      ? input
      : null;
  };
  // Presentation-only helpers cannot submit the form. A second submit,
  // additional input, or a button that can redirect still blocks inference.
  const helper = (node: Element) =>
    node instanceof win.HTMLButtonElement &&
    node.type === "button" &&
    !node.matches("[formaction],[formmethod],[formtarget]") &&
    (node.disabled ||
      /^(?:help|(?:show|hide) password)$/i.test(buttonText(node)));
  // Only the exact saved two-field, same-page POST profile can disambiguate
  // "Continue". Never guess from a generic button on another form.
  const postingForm = () =>
    el instanceof win.HTMLButtonElement &&
    el.type === "submit" &&
    !el.matches("[formaction],[formmethod],[formtarget]") &&
    el.form?.method === "post" &&
    el.form.action === document.URL &&
    !el.form.target
      ? el.form
      : null;
  const submitsLogin = ([user, password]: string[]) => {
    const form = postingForm();
    if (!form) return false;
    const u = loginField(user, form);
    const p = loginField(password, form);
    return (
      (u?.type === "email" || u?.type === "text") &&
      u.autocomplete === "username" &&
      p?.type === "password" &&
      p.autocomplete === "current-password" &&
      Array.from(form.elements).every(
        (node) =>
          node === u ||
          node === p ||
          node === el ||
          node.matches("fieldset,input[type=hidden]") ||
          helper(node),
      )
    );
  };
  if (
    el instanceof win.HTMLInputElement &&
    ["email", "text", "password"].includes(el.type)
  )
    return { kind: el.type, label: inputLabel(el).trim().slice(0, 201) };
  if (!el.matches('button,[role="button"]')) return null;
  const label = buttonText(el).slice(0, 201);
  const button = { kind: "button", label };
  if (!login || !/^continue$/i.test(label)) return button;
  return submitsLogin(login) ? { ...button, loginSubmit: true } : null;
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
