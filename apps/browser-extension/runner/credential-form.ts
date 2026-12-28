/**
 * The options page's credential form, validated before anything is stored.
 *
 * A credential is held for one origin, and the login profile that proves it
 * (`verify_login`) must live on that same origin: a profile that pointed
 * anywhere else would send the new password to a site the run was never armed
 * for. A selector that does not parse is refused here rather than at the first
 * step that needs it.
 */
import { drivable, withinOrigin } from "./origin";
import { validStandard } from "./standard-profile";
import type { LoginProfile, VaultEntry } from "./vault";

export interface CredentialForm {
  origin: string;
  username: string;
  password: string;
  loginUrl: string;
  changeUrl?: string;
  accountUrl?: string;
  usernameSelector: string;
  passwordSelector: string;
  submitSelector: string;
  signedInSelector: string;
  rejectedSelector: string;
}

export type FormError =
  | "origin"
  | "password"
  | "login_url"
  | "standard_urls"
  | "login_selector"
  | "login_incomplete";

export type FormResult =
  | { ok: true; entry: Omit<VaultEntry, "updatedAt"> }
  | { ok: false; error: FormError; field: keyof CredentialForm };

export const EMPTY_FORM: CredentialForm = {
  origin: "",
  username: "",
  password: "",
  loginUrl: "",
  usernameSelector: "",
  passwordSelector: "",
  submitSelector: "",
  signedInSelector: "",
  rejectedSelector: "",
};

export function entryFromForm(
  form: CredentialForm,
  parses: (selector: string) => boolean,
): FormResult {
  const origin = form.origin.trim();
  if (!drivable(origin)) return { ok: false, error: "origin", field: "origin" };
  if (form.password.length === 0)
    return { ok: false, error: "password", field: "password" };
  const selectors = [
    "usernameSelector",
    "passwordSelector",
    "submitSelector",
    "signedInSelector",
    "rejectedSelector",
  ] as const;
  const base = { origin, username: form.username, password: form.password };
  if (form.changeUrl?.trim() || form.accountUrl?.trim()) {
    const standard = {
      change: form.changeUrl?.trim() ?? "",
      login: form.loginUrl.trim(),
      account: form.accountUrl?.trim() ?? "",
    };
    if (
      !validStandard(standard, origin) ||
      !form.username.trim() ||
      selectors.some((field) => form[field].trim())
    )
      return { ok: false, error: "standard_urls", field: "changeUrl" };
    return { ok: true, entry: { ...base, standard } };
  }
  if (!form.loginUrl.trim() && !selectors.some((field) => form[field].trim())) {
    return { ok: true, entry: base };
  }
  for (const field of [
    "loginUrl",
    "passwordSelector",
    "submitSelector",
    "signedInSelector",
  ] as const) {
    if (!form[field].trim())
      return { ok: false, error: "login_incomplete", field };
  }
  if (!withinOrigin(form.loginUrl.trim(), origin)) {
    return { ok: false, error: "login_url", field: "loginUrl" };
  }
  for (const field of selectors) {
    const selector = form[field].trim();
    if (selector && !parses(selector))
      return { ok: false, error: "login_selector", field };
  }
  const login: LoginProfile = {
    url: form.loginUrl.trim(),
    passwordSelector: form.passwordSelector.trim(),
    submitSelector: form.submitSelector.trim(),
    signedInSelector: form.signedInSelector.trim(),
  };
  const username = form.usernameSelector.trim();
  const rejected = form.rejectedSelector.trim();
  if (username) login.usernameSelector = username;
  if (rejected) login.rejectedSelector = rejected;
  return { ok: true, entry: { ...base, login } };
}
