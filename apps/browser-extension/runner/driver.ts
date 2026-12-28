import type { RunnerStepRequest } from "@opensesame/api-client";
import { canVerify } from "./preflight";
import { STANDARD, observeForm, standardChange } from "./standard";

/**
 * One step, executed: the verb in the page, or the custody step in the vault.
 *
 * This is the controller of ADR 0076 §1 on the far side of the step channel.
 * The Host says *which* credential and *where*; this resolves the reference
 * and writes the value, and what it answers is a verdict about the page — a
 * `filled`, a `presence`, a `verified`, markup with the values stripped — never
 * the value. Every answer is built by `wire.ts`'s closed constructors and
 * checked by `guard` against the step it answers before it leaves.
 */

import type { DriverDeps, EpochState } from "./context";
import { WAIT_MS, ctxOf } from "./context";
import { driveChange } from "./model-port";
import { withinOrigin } from "./origin";
import type { StepPages } from "./ports";
import type { StandardProfile } from "./standard-profile";
import { verifyByFreshLogin } from "./verify";
import {
  type RunnerStepOutcome,
  dom,
  done,
  failed,
  filled,
  frame,
  guard,
  presence,
  redactKnown,
  sealed,
} from "./wire";

function moved(epoch: EpochState): void {
  epoch.epoch += 1;
  epoch.layout = null;
}

/** Whether the layout changed since the last read; advances the epoch if so. */
async function settleEpoch(pages: StepPages, epoch: EpochState): Promise<void> {
  const now = await pages.layout();
  if (epoch.layout !== null && epoch.layout !== now) epoch.epoch += 1;
  epoch.layout = now;
}

async function navigate(
  url: string,
  d: DriverDeps,
): Promise<RunnerStepOutcome> {
  // Checked before the browser is touched: a step cannot take the runner off
  // the origin it was armed for.
  if (!withinOrigin(url, d.run.origin)) return failed("navigation");
  const landed = await d.pages.navigate(url);
  if (landed === "timeout") return failed("timeout");
  if (landed === "navigation") return failed("navigation");
  moved(d.epoch);
  return done();
}

async function waitFor(
  selector: string,
  d: DriverDeps,
): Promise<RunnerStepOutcome> {
  const landed = await d.pages.waitFor(selector, d.waitMs ?? WAIT_MS);
  if (landed === "ok") return done();
  return failed(landed === "timeout" ? "timeout" : "no_such_element");
}

async function fill(
  reference: string,
  selector: string,
  d: DriverDeps,
): Promise<RunnerStepOutcome> {
  const value = await d.vault.resolve(reference, ctxOf(d));
  if (value === null) return failed("transport");
  const landed = await driveChange(
    d.pages,
    selector,
    reference === "current_password" ? "current" : "new",
    value,
  );
  moved(d.epoch);
  return filled(landed);
}

async function assertPresent(
  reference: string,
  selector: string,
  d: DriverDeps,
): Promise<RunnerStepOutcome> {
  const expected = await d.vault.resolve(reference, ctxOf(d));
  if (expected === null) return failed("transport");
  const state = await d.pages.presence(selector, expected);
  if (state === "invalid") return failed("no_such_element");
  const names = {
    present: "Present",
    absent: "Absent",
    mismatch: "Mismatch",
  } as const;
  return presence(names[state]);
}

/** The last check before a press: consent still stands, and the journal knows. */
const submissionGate = (d: DriverDeps) => async () =>
  !!d.recheckAfterReview &&
  (await d.recheckAfterReview()) &&
  (await d.vault.beginSubmission(ctxOf(d)));

async function submit(
  selector: string,
  d: DriverDeps,
): Promise<RunnerStepOutcome> {
  const pressed = await driveChange(
    d.pages,
    selector,
    "save",
    undefined,
    submissionGate(d),
  );
  moved(d.epoch);
  return pressed ? done() : failed("no_such_element");
}

async function readDom(
  strip: string[],
  d: DriverDeps,
): Promise<RunnerStepOutcome> {
  const known = await d.vault.secrets(ctxOf(d));
  const text = redactKnown(await d.pages.readDom(strip), known);
  await settleEpoch(d.pages, d.epoch);
  return dom(text, d.epoch.epoch);
}

async function screenshot(
  maskSelectors: string[],
  d: DriverDeps,
): Promise<RunnerStepOutcome> {
  if (!d.pages.captureSupported) return failed("refused");
  await settleEpoch(d.pages, d.epoch);
  const taken = await d.pages.capture(maskSelectors);
  if (taken === "unsupported") return failed("refused");
  if (taken === null) return failed("transport");
  // The mask was composited under one layout. If the page moved between the
  // mask and the still, the epoch advances past the one the Host asked for and
  // the Host drops the frame, rather than vouching for covers that may be
  // misplaced. The epoch is reported as it stands, never as it was requested.
  if (taken.before !== taken.after) moved(d.epoch);
  return frame(taken.image, d.epoch.epoch, taken.covered);
}

async function custody(
  request: Extract<
    RunnerStepRequest,
    { step: "generate_candidate" | "seal_candidate" | "promote_candidate" }
  >,
  d: DriverDeps,
): Promise<RunnerStepOutcome> {
  const ctx = ctxOf(d);
  if (request.step === "generate_candidate") {
    if (!(await canVerify(d))) return failed("transport");
    return (await d.vault.generate(ctx, request.handle))
      ? done()
      : failed("transport");
  }
  if (request.step === "seal_candidate") {
    // Fail closed: anything but a proven backup is the answer that stops the run.
    return sealed(
      await d.vault.seal(ctx, request.handle, d.backup).catch(() => false),
    );
  }
  return (await d.vault.promote(ctx, request.handle))
    ? done()
    : failed("transport");
}

type StandardAct = Extract<
  RunnerStepRequest,
  { step: "submit" | "fill_credential" | "assert_present" }
>;
const STANDARD_ACTS = {
  submit: "click",
  fill_credential: "fill",
  assert_present: "check",
} as const;

/** Fill, check or press the locally approved form. */
async function standardAct(
  request: StandardAct,
  url: string,
  d: DriverDeps,
): Promise<RunnerStepOutcome> {
  const value = await d.vault.sealedForForm(
    ctxOf(d),
    request.step === "submit" ? undefined : request.reference,
  );
  if (!value) return failed("transport");
  const action = STANDARD_ACTS[request.step];
  const ok = await standardChange(
    d.pages,
    url,
    action,
    value,
    submissionGate(d),
  );
  if (action === "check") return presence(ok ? "Present" : "Mismatch");
  moved(d.epoch);
  if (action === "fill") return filled(ok);
  return ok ? done() : failed("no_such_element");
}

/** A step on an origin with a standard profile names the form, not a selector. */
async function standardStep(
  request: Extract<RunnerStepRequest, { selector: string }>,
  standard: StandardProfile | undefined,
  d: DriverDeps,
): Promise<RunnerStepOutcome> {
  if (!standard || request.selector !== STANDARD)
    return failed("no_such_element");
  switch (request.step) {
    case "wait_for":
      return (await observeForm(d.pages, standard.change, "change"))
        ? done()
        : failed("timeout");
    case "submit":
    case "fill_credential":
    case "assert_present":
      return standardAct(request, standard.change, d);
    default:
      return failed("transport");
  }
}

async function execute(
  request: RunnerStepRequest,
  d: DriverDeps,
): Promise<RunnerStepOutcome> {
  if ("selector" in request) {
    const standard = (await d.vault.getEntry(d.run.origin))?.standard;
    if (standard || request.selector === STANDARD)
      return standardStep(request, standard, d);
  }
  return carryOut(request, d);
}

async function carryOut(
  request: RunnerStepRequest,
  d: DriverDeps,
): Promise<RunnerStepOutcome> {
  switch (request.step) {
    case "navigate":
      return navigate(request.url, d);
    case "wait_for":
      return waitFor(request.selector, d);
    case "fill_credential":
      return fill(request.reference, request.selector, d);
    case "assert_present":
      return assertPresent(request.reference, request.selector, d);
    case "submit":
      return submit(request.selector, d);
    case "read_dom_redacted":
      return readDom(request.strip, d);
    case "screenshot_redacted":
      return screenshot(request.mask_selectors, d);
    case "verify_login":
      return verifyByFreshLogin(request.reference, d);
    case "generate_candidate":
    case "seal_candidate":
    case "promote_candidate":
      return custody(request, d);
    // A ceremony capture seals to a recipient the Host defines, and no scheme
    // for that envelope exists to seal to. Refused as a failure rather than
    // answered with something that merely looks sealed.
    case "capture_credential":
    case "capture_download":
      return failed("transport");
    default:
      return failed("transport");
  }
}

/**
 * Execute `request` and return what to settle. Never throws: a step that
 * cannot be carried out is a `failed` outcome, which is a verdict the Host
 * knows how to read, and an unreadable answer is never sent in its place.
 */
export async function runStep(
  request: RunnerStepRequest,
  d: DriverDeps,
): Promise<RunnerStepOutcome> {
  let outcome: RunnerStepOutcome;
  try {
    outcome = await execute(request, d);
  } catch {
    outcome = failed("transport");
  }
  const known = await d.vault.secrets(ctxOf(d)).catch(() => []);
  return guard(request.step, outcome, known);
}
