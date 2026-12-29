import { decide } from "@opensesame/cua-password-reset/control-decision";
import type { FormMemory } from "./form-memory";
import { awaitAccount } from "./handoff";
import { localLabel } from "./local-label";
import { modelLabel, unchanged } from "./observation";
import type { StepPages } from "./ports";
import { semanticBoard } from "./semantic-board";
import type { FormTask, StandardField } from "./standard-page";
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

function plannedChoice(fields: StandardField[], task: FormTask) {
  const move = planForm(fields, task);
  if (!move) return null;
  const field = fields[move.index];
  if (!field) return null;
  return { move, field, choice: { index: move.index, expected: fields } };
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
  if (action === "check")
    return (
      (await pages.standard?.(url, "change", {
        type: "check",
        value: candidate,
        index: 0,
        expected: fields,
      })) === "ok"
    );
  const plan = plannedChoice(fields, "change");
  if (!plan) return false;
  const { move: next, field, choice } = plan;
  if (action === "click") {
    if (
      next.action !== "save" ||
      field.kind !== "button" ||
      !recheck ||
      !(await recheck())
    )
      return false;
    return (
      (await pages.standard?.(url, "change", {
        ...choice,
        type: "click",
        candidate,
      })) === "ok"
    );
  }
  if (
    next.action !== "new" ||
    field.autocomplete !== "new-password" ||
    field.filled
  )
    return false;
  return (
    (await pages.standard?.(url, "change", {
      ...choice,
      type: "fill",
      value: candidate,
    })) === "ok"
  );
}

function loginValue(
  action: string,
  field: StandardField,
  username: string,
  candidate: string,
) {
  if (action === "identifier" && field.autocomplete === "username")
    return username;
  if (action === "password" && field.autocomplete === "current-password")
    return candidate;
  return null;
}

function availableField(
  fields: StandardField[],
  move: ReturnType<typeof planForm>,
  used: ReadonlySet<string>,
) {
  if (!move || used.has(move.action)) return null;
  const field = fields[move.index];
  return field && !field.filled ? { field, move } : null;
}

export async function standardLogin(
  pages: StepPages,
  profile: StandardProfile,
  username: string,
  candidate: string,
  active: () => Promise<boolean>,
  memory?: FormMemory | null,
) {
  const used = new Set<string>();
  for (let step = 0; step < 3; step++) {
    const fields = await observeForm(pages, profile.login, "login", step === 2);
    if (!fields) return false;
    const infer = () => planForm(fields, "login");
    const selected = memory ? await memory.choose(fields, infer) : infer();
    const available = availableField(fields, selected, used);
    if (!available) return false;
    const { field, move } = available;
    const choice = { index: move.index, expected: fields };
    if (step === 2) {
      if (
        move.action !== "login" ||
        field.kind !== "button" ||
        !(await active())
      )
        return false;
      if (
        (await pages.standard?.(profile.login, "login", {
          ...choice,
          type: "click",
          candidate,
          username,
        })) !== "ok"
      )
        return false;
      return awaitAccount(pages, profile.account, username, active, (step) =>
        memory?.userStep(step),
      );
    }
    const value = loginValue(move.action, field, username, candidate);
    if (
      !value ||
      (await pages.standard?.(profile.login, "login", {
        ...choice,
        type: "fill",
        value,
      })) !== "ok"
    )
      return false;
    used.add(move.action);
  }
  return false;
}
