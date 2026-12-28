import { decide } from "@opensesame/cua-password-reset/control-decision";
import { awaitAccount } from "./handoff";
import { localLabel } from "./local-label";
import { modelLabel, unchanged } from "./observation";
import type { StepPages } from "./ports";
import { semanticBoard } from "./semantic-board";
import type { FormAction, FormTask, StandardField } from "./standard-page";
import type { StandardProfile } from "./standard-profile";

const pause = () => new Promise((resolve) => setTimeout(resolve, 60));

// Host capability for a locally approved form. Never sent to querySelector.
export const STANDARD = "@standard-form";

export async function observeForm(
  pages: StepPages,
  url: string,
  task: FormTask,
  click = false,
) {
  const until = Date.now() + 2500;
  while (Date.now() < until) {
    const fields = await pages.standard?.(url, task);
    if (
      fields === "wait" ||
      (Array.isArray(fields) && click && fields.some((f) => f.disabled))
    ) {
      await pause();
      continue;
    }
    if (
      !Array.isArray(fields) ||
      !unchanged(fields, await pages.standard?.(url, task))
    )
      return null;
    return fields;
  }
  return null;
}

export function planForm(fields: StandardField[], task: FormTask) {
  const normalized = semanticBoard(fields.map(localLabel));
  if (!normalized) return null;
  // The isolated observer has already required a single POST form with
  // browser-standard field purposes, one submit, and no conflicting inputs.
  if (task === "login") {
    for (const f of normalized) {
      if (f.kind === "button" && /^continue$/i.test(modelLabel(f.label)))
        f.label = "Sign in";
    }
  }
  return decide(task, normalized);
}

export async function standardChange(
  pages: StepPages,
  url: string,
  action: "fill" | "check" | "click",
  candidate: string,
  recheck?: () => Promise<boolean>,
) {
  const fields = await observeForm(pages, url, "change", action === "click");
  if (!fields) return false;
  const act = async (step: FormAction) =>
    (await pages.standard?.(url, "change", step)) === "ok";
  if (action === "check")
    return act({ type: "check", value: candidate, index: 0, expected: fields });
  const next = planForm(fields, "change");
  if (!next) return false;
  const field = fields[next.index];
  if (!field) return false;
  const choice = { index: next.index, expected: fields };
  if (action === "click") {
    if (
      next.action !== "save" ||
      field.kind !== "button" ||
      !recheck ||
      !(await recheck())
    )
      return false;
    return act({ ...choice, type: "click", candidate });
  }
  if (
    next.action !== "new" ||
    field.autocomplete !== "new-password" ||
    field.filled
  )
    return false;
  return act({ ...choice, type: "fill", value: candidate });
}

async function signedIn(
  pages: StepPages,
  profile: StandardProfile,
  username: string,
) {
  const until = Date.now() + 6000;
  while (Date.now() < until) {
    await pause();
    if (await pages.account?.(profile.account, username).catch(() => false))
      return true;
  }
  return false;
}

export async function standardLogin(
  pages: StepPages,
  profile: StandardProfile,
  username: string,
  candidate: string,
  active: () => Promise<boolean>,
) {
  const act = async (step: FormAction) =>
    (await pages.standard?.(profile.login, "login", step)) === "ok";
  const valueFor = (action: string, field: StandardField) => {
    if (action === "identifier" && field.autocomplete === "username")
      return username;
    if (action === "password" && field.autocomplete === "current-password")
      return candidate;
    return null;
  };
  const used = new Set<string>();
  for (let step = 0; step < 3; step++) {
    const fields = await observeForm(pages, profile.login, "login", step === 2);
    if (!fields) return false;
    const move = planForm(fields, "login");
    if (!move || used.has(move.action)) return false;
    const field = fields[move.index];
    if (!field || field.filled) return false;
    const choice = { index: move.index, expected: fields };
    if (step === 2)
      return (
        move.action === "login" &&
        field.kind === "button" &&
        (await act({ ...choice, type: "click", candidate, username })) &&
        signedIn(pages, profile, username)
      );
    const value = valueFor(move.action, field);
    if (!value || !(await act({ ...choice, type: "fill", value })))
      return false;
    used.add(move.action);
  }
  return false;
}
