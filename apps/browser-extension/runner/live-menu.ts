// Runs only in the top frame in an isolated world. No events, input values,
// arbitrary page text or cookies cross this boundary.
export function liveMenu(
  origin: string,
  selection?: { labels: string[]; index: number; pageUrl: string },
) {
  if (
    window.top !== window ||
    location.origin !== origin ||
    location.search ||
    (location.hash && !/^#\/?[a-z/-]{1,64}$/i.test(location.hash))
  )
    return "stop";
  if (
    document.querySelector(
      "iframe,object,embed,[data-sitekey],input[autocomplete~='one-time-code'],[autocomplete~='webauthn'],[role=dialog]",
    ) ||
    /captcha|security check|verify (?:that )?you|robot check|human verification|challenge|verification code|one.time code|passkey|security key|two.factor|approve (?:this|the) sign.in/i.test(
      document.body.innerText,
    )
  )
    return "stop";
  if (document.querySelector("input[type=password]")) return "form";
  if (document.querySelector("[aria-busy=true]")) return "wait";
  const email = document.querySelector<HTMLInputElement>("input[type=email]");
  if (
    email &&
    document.forms.length === 1 &&
    email.form &&
    email.form.method === "post" &&
    email.form.action === location.href &&
    !location.hash &&
    email.getClientRects().length &&
    /reset|recover/i.test(email.form.innerText)
  )
    return "request";
  const labels: string[] = [];
  const controls: HTMLElement[] = [];
  for (const el of document.querySelectorAll<HTMLElement>(
    "a[href],nav button,[role=navigation] button,[role=menuitem],[role=tab]",
  )) {
    if (
      el.closest(
        "form,[hidden],[inert],[aria-hidden=true],[contenteditable]",
      ) ||
      el.matches(":disabled,[aria-disabled=true],[download],[target]") ||
      !el.getClientRects().length ||
      !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
    )
      continue;
    if (el instanceof HTMLAnchorElement) {
      const url = new URL(el.href);
      if (url.origin !== origin || url.username || url.password || url.search)
        continue;
    }
    const referenced = el
      .getAttribute("aria-labelledby")
      ?.trim()
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent?.trim())
      .filter(Boolean)
      .join(" ");
    const label = (
      referenced ||
      el.getAttribute("aria-label")?.trim() ||
      el.innerText
    )
      .trim()
      .replace(/\s+/g, " ");
    if (
      !/^(?:my |your )?(?:menu|account|profile|account settings|preferences|settings|security|security settings|account security|password(?: and security)?|privacy|privacy and security|manage account|login|log in|sign in|sign-in options|forgot password\??|password reset|change password|reset password|recover account|help)$/i.test(
        label,
      )
    )
      continue;
    controls.push(el);
    labels.push(label);
  }
  if (!labels.length) return "wait";
  if (
    labels.length > 24 ||
    new Set(labels.map((s) => s.toLowerCase())).size !== labels.length
  )
    return "stop";
  if (selection) {
    if (location.href !== selection.pageUrl) return "stop";
    const el = controls[selection.index];
    if (!el || JSON.stringify(labels) !== JSON.stringify(selection.labels))
      return "stop";
    el.scrollIntoView({ block: "center" });
    const box = el.getBoundingClientRect();
    if (
      !el.contains(
        document.elementFromPoint(
          box.x + box.width / 2,
          box.y + box.height / 2,
        ),
      )
    )
      return "stop";
    el.animate(
      [{ outline: "4px solid #095bd6" }, { outline: "4px solid #ef8a00" }],
      { duration: 850, direction: "alternate", iterations: 10 },
    );
  }
  return labels;
}
