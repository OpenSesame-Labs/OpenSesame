import type { StepPages } from "./ports";

// This isolated-world observer returns only an interaction category. Never
// inspect a challenge value, parse provider parameters or answer a prompt.
export function pfHandoff(origin: string) {
  if (window.top !== window || location.origin !== origin) return null;
  const text = document.body.innerText;
  if (
    document.querySelector('input[autocomplete~="one-time-code"]') ||
    /verification code|approve (?:this |the )?(?:sign.in|request)|check your (?:phone|authenticator)|two.factor|código de verificación|code de vérification/i.test(
      text,
    )
  )
    return "verification";
  if (
    document.querySelector('input[autocomplete~="webauthn"]') ||
    /passkey|security key|clé de sécurité|llave de seguridad/i.test(text)
  )
    return "authenticator";
  if (
    /single sign.on|sign in with (?:google|apple|microsoft)|company login|\bSSO\b|magic link|passwordless/i.test(
      text,
    )
  )
    return "provider";
  return null;
}

// The person operates the site's native verification UI. The only automatic
// action after a handoff is checking evidence at the exact approved URL.
export async function awaitAccount(
  pages: Pick<StepPages, "account" | "handoff" | "focusForUser">,
  url: string,
  user: string,
  active: () => Promise<boolean>,
) {
  const start = Date.now();
  let end = start + 6000;
  let handed = false;
  let seen = false;
  while (Date.now() < end) {
    await new Promise((resolve) => setTimeout(resolve, handed ? 300 : 100));
    const ok = await pages.account?.(url, user).catch(() => false);
    if (ok && seen) return active();
    seen = !!ok;
    if (!ok && !handed && (await pages.handoff?.().catch(() => false))) {
      if (!(await active())) return false;
      handed = true;
      end = start + 45000;
      await pages.focusForUser?.();
    }
    if (handed && !(await active())) return false;
  }
  return false;
}
