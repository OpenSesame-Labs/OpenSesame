/** How a run signs in to a site, and how that is read back from rest. */
import {
  type BoundaryValue,
  isJsonObject,
  isString,
} from "@opensesame/os-domain";
import { withinOrigin } from "./origin";

/** How the runner proves a credential works by using it (`verify_login`). */
export interface LoginProfile {
  url: string;
  usernameSelector?: string;
  passwordSelector: string;
  submitSelector: string;
  /** Present only once signed in. */
  signedInSelector: string;
  /** Present only when the site refuses the credential. */
  rejectedSelector?: string;
}

export interface StandardProfile {
  change: string;
  login: string;
  account: string;
}

export function validStandard(profile: StandardProfile, origin: string) {
  const urls = [profile.change, profile.login, profile.account];
  return (
    new Set(urls).size === 3 &&
    urls.every((value) => {
      if (!withinOrigin(value, origin)) return false;
      const url = new URL(value);
      return !url.hash && !url.search && url.href === value;
    })
  );
}

export function hasText(value: BoundaryValue): value is string {
  return isString(value) && value.length > 0;
}

export function decodeProfile(value: BoundaryValue): LoginProfile | undefined {
  if (!isJsonObject(value)) return undefined;
  const { url, usernameSelector, passwordSelector, submitSelector } = value;
  const { signedInSelector, rejectedSelector } = value;
  if (
    !hasText(url) ||
    !hasText(passwordSelector) ||
    !hasText(submitSelector) ||
    !hasText(signedInSelector)
  ) {
    return undefined;
  }
  const profile: LoginProfile = {
    url,
    passwordSelector,
    submitSelector,
    signedInSelector,
  };
  if (hasText(usernameSelector)) profile.usernameSelector = usernameSelector;
  if (hasText(rejectedSelector)) profile.rejectedSelector = rejectedSelector;
  return profile;
}

export function decodeStandard(
  value: BoundaryValue,
  origin: string,
): StandardProfile | null {
  if (!isJsonObject(value)) return null;
  const { change, login, account } = value;
  if (!hasText(change) || !hasText(login) || !hasText(account)) return null;
  const standard = { change, login, account };
  return validStandard(standard, origin) ? standard : null;
}
