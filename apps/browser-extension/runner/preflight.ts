import type { DriverDeps } from "./context";
import { withinOrigin } from "./origin";
import { observeForm, planForm } from "./standard";
import type { StandardField } from "./standard-page";

// Predict whether verification can reach a submit using only a copy of
// the public form metadata. Never type, click or generate a secret here.
export function canPlanLogin(observed: StandardField[]) {
  const fields = observed.map((field) => ({ ...field }));
  const used = new Set<string>();
  for (let i = 0; i < 3; i++) {
    const move = planForm(fields, "login");
    if (!move || used.has(move.action)) return false;
    const field = fields[move.index];
    if (!field || field.filled) return false;
    if (i === 2) return move.action === "login" && field.kind === "button";
    if (
      !(move.action === "identifier" && field.autocomplete === "username") &&
      !(move.action === "password" && field.autocomplete === "current-password")
    )
      return false;
    field.filled = true;
    used.add(move.action);
  }
  return false;
}
export async function canVerify(d: DriverDeps) {
  const entry = await d.vault.getEntry(d.run.origin);
  if (!entry) return false;
  if (!entry.standard)
    return !!entry.login && withinOrigin(entry.login.url, d.run.origin);
  const login = entry.standard.login;
  if (!withinOrigin(login, d.run.origin)) return false;
  const preview = await d.pages.fresh(login);
  if (!preview) return false;
  try {
    const fields = await observeForm(preview, login, "login");
    return !!fields && canPlanLogin(fields);
  } finally {
    await preview.close();
  }
}
