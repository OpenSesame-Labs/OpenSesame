import type { UserStep } from "./form-memory";
import type { StepPages } from "./ports";

// This isolated-world observer returns only an interaction category. Never
// inspect a challenge value, parse provider parameters or answer a prompt.
export function pfHandoff(origin: string) {
  if (window.top !== window || location.origin !== origin) return null;
  const text = document.body.innerText;
  const secondFactor =
    /two[ -]factor|second factor|two[ -]step verification|approve (?:this |the )?sign.in.{0,80}check your (?:phone|authenticator)/is.test(
      text,
    );
  function hasChallenge() {
    return (
      document.querySelector("[data-sitekey],iframe[title*='captcha' i]") ||
      /captcha|verify (?:that )?you|human verification|robot check|security check/i.test(
        text,
      )
    );
  }
  const challenge = hasChallenge();
  // A provider link on the submitted form is not a new prompt. Wait
  // without offering a handoff while that exact submitter remains visible.
  if (
    !secondFactor &&
    !challenge &&
    !document.querySelector(
      'input[autocomplete~="one-time-code"],input[autocomplete~="webauthn"],[role="alert"]:not(:empty)',
    ) &&
    !/verification code|código de verificación|code de vérification|passkey|security key|clé de sécurité|llave de seguridad/i.test(
      text,
    ) &&
    Array.from(document.querySelectorAll("button")).some(
      (button) =>
        Object.hasOwn(button, Symbol.for("opensesame.pendingLogin")) &&
        button.form?.querySelector('input[type="password"]') &&
        button.checkVisibility({
          checkOpacity: true,
          checkVisibilityCSS: true,
        }),
    )
  )
    return null;
  // Alternate login paths cannot attest to the password, even when
  // the page offers a second factor alongside them.
  if (
    /single sign.on|(?:sign in|log in|continue) with (?:google|apple|microsoft|github)|company login|\bSSO\b|magic link|passwordless/i.test(
      text,
    )
  )
    return "provider";
  if (
    document.querySelector('input[autocomplete~="webauthn"]') ||
    /passkey|security key|clé de sécurité|llave de seguridad/i.test(text)
  )
    return "authenticator";
  if (secondFactor) return "verification";
  // A generic code prompt may itself be a passwordless sign-in.
  if (
    document.querySelector('input[autocomplete~="one-time-code"]') ||
    /verification code|código de verificación|code de vérification/i.test(text)
  )
    return "provider";
  if (challenge) return "verification";
  // A password field alone can still belong to the submitted document.
  // Keep polling without focusing the tab or repeating the submission.
  return null;
}

function recordUserStep(step: UserStep, observer?: (step: UserStep) => void) {
  observer?.(step);
}

// The person operates the site's native verification UI. The only automatic
// action after a handoff is checking evidence at the exact approved URL.
export async function awaitAccount(
  pages: Pick<StepPages, "account" | "handoff" | "focusForUser">,
  url: string,
  user: string,
  active: () => Promise<boolean>,
  onUserStep?: (step: UserStep) => void,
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
    const step = !ok && (await pages.handoff?.().catch(() => null));
    if (step && step !== "verification") return false;
    if (step && !handed) {
      if (!(await active())) return false;
      handed = true;
      recordUserStep(step, onUserStep);
      end = start + 45000;
      await pages.focusForUser?.();
    }
    if (handed && !(await active())) return false;
  }
  return false;
}
