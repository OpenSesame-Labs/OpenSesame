import { withinOrigin } from "./origin";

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
