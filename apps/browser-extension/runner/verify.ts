/**
 * `verify_login`: prove the new credential works by using it (ADR 0076 §9).
 *
 * A fresh login, never a probe of the old value, and never in the session the
 * change was made in: that session is signed in already, so a "login" there
 * proves only that the site remembers it. The runner opens a clean private
 * browsing context, signs in with the candidate, and reports what it saw.
 *
 * Three answers, and the third is the one that is easy to lose: `Works` when the
 * signed-in marker appears, `Rejected` when the site's refusal appears and the
 * marker does not, and `Indeterminate` for everything else — no profile to log
 * in with, no private context to do it in, a page that offered neither marker
 * (a second step, a challenge). Indeterminate is never read as either of the
 * others; the executor parks it for a person.
 */
import { driveLogin } from "@opensesame/cua-password-reset/control-decision";
import { type DriverDeps, ctxOf } from "./context";
import { pageControl } from "./model-port";
import { withinOrigin } from "./origin";
import type { StepPages } from "./ports";
import { standardLogin } from "./standard";
import type { StandardProfile } from "./standard-profile";
import type { LoginProfile, RunContext } from "./vault";
import { type RunnerStepOutcome, failed, verified } from "./wire";

export const LOGIN_WINDOW_MS = 20_000;
const SLICE_MS = 1_000;

async function outcomeOf(
  pages: StepPages,
  signedIn: string,
  rejected: string | undefined,
  windowMs: number,
): Promise<"Works" | "Rejected" | "Indeterminate"> {
  const until = Date.now() + windowMs;
  while (Date.now() < until) {
    // A slice never outlasts the window: a fixed one would let a short window
    // run a whole second, and a long one overrun by as much.
    const slice = Math.min(SLICE_MS, Math.max(0, until - Date.now()));
    if ((await pages.waitFor(signedIn, slice)) === "ok") return "Works";
    if (rejected && (await pages.waitFor(rejected, 0)) === "ok")
      return "Rejected";
  }
  return "Indeterminate";
}

async function verifyStandard(
  reference: string,
  d: DriverDeps,
  ctx: RunContext,
  username: string,
  profile: StandardProfile,
): Promise<RunnerStepOutcome> {
  const sealed = await d.vault.sealedForForm(ctx, reference);
  if (!sealed || !withinOrigin(profile.login, d.run.origin))
    return verified("Indeterminate");
  const clean = await d.pages.fresh(profile.login);
  if (!clean) return verified("Indeterminate");
  const memory = await d.vault
    .formMemory(d.run.origin, profile)
    .catch(() => null);
  let confirmed = false;
  try {
    const ok = await standardLogin(
      clean,
      profile,
      username,
      sealed,
      d.recheckAfterReview ?? (async () => false),
      memory,
    );
    confirmed = ok && (await d.vault.confirmForm(ctx, reference));
    return verified(confirmed ? "Works" : "Indeterminate");
  } finally {
    await memory?.finish(confirmed).catch(() => undefined);
    await clean.close().catch(() => undefined);
  }
}

function submitLogin(
  clean: StepPages,
  profile: LoginProfile,
  username: string,
  password: string,
) {
  return driveLogin(
    profile.usernameSelector
      ? pageControl(clean, profile.usernameSelector, username)
      : null,
    pageControl(clean, profile.passwordSelector, password),
    pageControl(
      clean,
      profile.submitSelector,
      undefined,
      undefined,
      profile.usernameSelector
        ? [profile.usernameSelector, profile.passwordSelector]
        : undefined,
    ),
  );
}

export async function verifyByFreshLogin(
  reference: string,
  d: DriverDeps,
): Promise<RunnerStepOutcome> {
  const ctx = ctxOf(d);
  const entry = await d.vault.getEntry(d.run.origin);
  const password = await d.vault.resolve(reference, ctx);
  if (password === null) return failed("transport");
  if (entry?.standard)
    return verifyStandard(reference, d, ctx, entry.username, entry.standard);
  const profile = entry?.login;
  if (!entry || !profile || !withinOrigin(profile.url, d.run.origin)) {
    return verified("Indeterminate");
  }
  const clean = await d.pages.fresh(profile.url);
  if (clean === null) return verified("Indeterminate");
  try {
    if ((await clean.waitFor(profile.passwordSelector)) !== "ok") {
      return verified("Indeterminate");
    }
    const pressed = await submitLogin(clean, profile, entry.username, password);
    if (!pressed) return verified("Indeterminate");
    const outcome = await outcomeOf(
      clean,
      profile.signedInSelector,
      profile.rejectedSelector,
      d.loginWindowMs ?? LOGIN_WINDOW_MS,
    );
    if (
      outcome === "Works" &&
      reference !== "current_password" &&
      !(await d.vault.confirmForm(ctx, reference))
    )
      return verified("Indeterminate");
    return verified(outcome);
  } finally {
    await clean.close().catch(() => undefined);
  }
}
