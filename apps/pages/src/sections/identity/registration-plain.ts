import {
  type LocalScopeRoles,
  defaultScopeRoles,
} from "@opensesame/app-core/lib/local-application-policy.js";
import type { OrganizationRole } from "@opensesame/os-domain";
import type { RegistrationDraft } from "./registration-draft.js";

/**
 * The plain-language reading of a registration draft: who may use the app
 * and where sign-in returns. It edits the same draft as the technical fields,
 * so the two views can never disagree.
 */

/**
 * Plain names for scopes, for reading a registration back. Local sign-in
 * issues `openid` alone, so the plain view offers no scope toggles: one
 * that saved but did nothing would promise what sign-in does not deliver.
 */
export const PLAIN_SCOPES: readonly {
  scope: string;
  title: string;
  detail: string;
}[] = [
  {
    scope: "openid",
    title: "Confirm who you are",
    detail: "Always on: sign-in needs it. The app gets an ID only it can use.",
  },
  {
    scope: "profile",
    title: "See your name",
    detail: "Your display name, nothing more.",
  },
  {
    scope: "email",
    title: "See your email address",
    detail: "The address on your account.",
  },
  {
    scope: "offline_access",
    title: "Stay signed in",
    detail: "Keep access while you are not using the app.",
  },
];

export type Audience = "everyone" | "admins" | "owners";

export const AUDIENCES: readonly {
  value: Audience;
  label: string;
  roles: readonly OrganizationRole[];
}[] = [
  {
    value: "everyone",
    label: "Everyone in the organization",
    roles: ["owner", "admin", "member"],
  },
  { value: "admins", label: "Owners and admins", roles: ["owner", "admin"] },
  { value: "owners", label: "Owners only", roles: ["owner"] },
];

export function scopeNames(scopes: string): string[] {
  return [...new Set(scopes.trim().split(/\s+/).filter(Boolean))];
}

/** The policy the form would save: explicit rows, else the safe defaults. */
export function effectivePolicy(draft: RegistrationDraft): LocalScopeRoles[] {
  return defaultScopeRoles(scopeNames(draft.scopes)).map(
    (fallback) =>
      draft.scopeRoles.find((row) => row.scope === fallback.scope) ?? fallback,
  );
}

function sameRoles(
  a: readonly OrganizationRole[],
  b: readonly OrganizationRole[],
): boolean {
  return a.length === b.length && a.every((role) => b.includes(role));
}

/**
 * One audience when every permission admits the same people; `null` when
 * the rules differ per permission (only the technical view can show them).
 */
export function audienceOf(draft: RegistrationDraft): Audience | null {
  const policy = effectivePolicy(draft);
  const first = policy[0];
  if (!first || !policy.every((row) => sameRoles(row.roles, first.roles)))
    return null;
  return (
    AUDIENCES.find((preset) => sameRoles(preset.roles, first.roles))?.value ??
    null
  );
}

function rolesOf(audience: Audience | null): OrganizationRole[] {
  return [
    ...(AUDIENCES.find((preset) => preset.value === audience)?.roles ?? []),
  ];
}

/** The same audience for every permission the app asks for. */
export function withAudience(
  draft: RegistrationDraft,
  audience: Audience,
): RegistrationDraft {
  return {
    ...draft,
    scopeRoles: scopeNames(draft.scopes).map((scope) => ({
      scope,
      roles: rolesOf(audience),
    })),
  };
}

export function redirectLines(redirects: string): string[] {
  return redirects.split("\n");
}

/** Replaces the first callback and keeps any others. */
export function withReturnAddress(
  draft: RegistrationDraft,
  address: string,
): RegistrationDraft {
  const [, ...rest] = redirectLines(draft.redirects);
  return { ...draft, redirects: [address, ...rest].join("\n") };
}
