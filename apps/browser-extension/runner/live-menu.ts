// Runs only in the top frame in an isolated world. No events, input values,
// arbitrary page text or cookies cross this boundary. It is sent to the page as
// source, so every helper has to stay inside it.
export function liveMenu(
  origin: string,
  selection?: { labels: string[]; index: number; pageUrl: string },
) {
  const accountRoute =
    /^(?:my |your )?(?:menu|account|profile|account settings|preferences|settings|security|security settings|account security|password(?: and security)?|privacy|privacy and security|manage account|login|log in|sign in|sign-in options|forgot password\??|password reset|change password|reset password|recover account|help)$/i;
  const elsewhere = () =>
    window.top !== window ||
    location.origin !== origin ||
    location.search !== "" ||
    (location.hash !== "" && !/^#\/?[a-z/-]{1,64}$/i.test(location.hash));
  const challenged = () =>
    document.querySelector(
      "iframe,object,embed,[data-sitekey],input[autocomplete~='one-time-code'],[autocomplete~='webauthn'],[role=dialog]",
    ) !== null ||
    /captcha|security check|verify (?:that )?you|robot check|human verification|challenge|verification code|one.time code|passkey|security key|two.factor|approve (?:this|the) sign.in/i.test(
      document.body.innerText,
    );
  const unusable = (el: HTMLElement) =>
    el.closest("form,[hidden],[inert],[aria-hidden=true],[contenteditable]") !==
      null ||
    el.matches(":disabled,[aria-disabled=true],[download],[target]") ||
    !el.getClientRects().length ||
    !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  const leaves = (el: HTMLElement) => {
    if (!(el instanceof HTMLAnchorElement)) return false;
    const url = new URL(el.href);
    return (
      url.origin !== origin || url.username + url.password + url.search !== ""
    );
  };
  const labelOf = (el: HTMLElement) => {
    const referenced = el
      .getAttribute("aria-labelledby")
      ?.trim()
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent?.trim())
      .filter(Boolean)
      .join(" ");
    return (referenced || el.getAttribute("aria-label")?.trim() || el.innerText)
      .trim()
      .replace(/\s+/g, " ");
  };
  const highlight = (el: HTMLElement) => {
    el.scrollIntoView({ block: "center" });
    const box = el.getBoundingClientRect();
    const top = document.elementFromPoint(
      box.x + box.width / 2,
      box.y + box.height / 2,
    );
    if (!el.contains(top)) return false;
    el.animate(
      [{ outline: "4px solid #095bd6" }, { outline: "4px solid #ef8a00" }],
      { duration: 850, direction: "alternate", iterations: 10 },
    );
    return true;
  };
  const asksForEmail = () => {
    const email = document.querySelector<HTMLInputElement>("input[type=email]");
    return (
      email?.form != null &&
      document.forms.length === 1 &&
      email.form.method === "post" &&
      email.form.action === location.href &&
      !location.hash &&
      email.getClientRects().length > 0 &&
      /reset|recover/i.test(email.form.innerText)
    );
  };
  const labels: string[] = [];
  const controls: HTMLElement[] = [];
  // The menu must still be the one the person chose from.
  const chosen = (pick: NonNullable<typeof selection>) => {
    const el = controls[pick.index];
    return (
      location.href === pick.pageUrl &&
      el !== undefined &&
      JSON.stringify(labels) === JSON.stringify(pick.labels) &&
      highlight(el)
    );
  };
  if (elsewhere() || challenged()) return "stop";
  if (document.querySelector("input[type=password]")) return "form";
  if (document.querySelector("[aria-busy=true]")) return "wait";
  if (asksForEmail()) return "request";
  for (const el of document.querySelectorAll<HTMLElement>(
    "a[href],nav button,[role=navigation] button,[role=menuitem],[role=tab]",
  )) {
    if (unusable(el) || leaves(el)) continue;
    const label = labelOf(el);
    if (!accountRoute.test(label)) continue;
    controls.push(el);
    labels.push(label);
  }
  if (!labels.length) return "wait";
  const distinct = new Set(labels.map((s) => s.toLowerCase())).size;
  if (labels.length > 24 || distinct !== labels.length) return "stop";
  return selection && !chosen(selection) ? "stop" : labels;
}
