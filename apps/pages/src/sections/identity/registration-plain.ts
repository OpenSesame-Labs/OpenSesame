import {
  type LocalScopeRoles,
  defaultScopeRoles,
} from "@opensesame/app-core/lib/local-application-policy.js";
import type { OrganizationRole } from "@opensesame/os-domain";
import type { RegistrationDraft } from "./registration-draft.js";

/**
 * The plain-language reading of a registration draft: who may use the app,
 * where sign-in returns, and what the app may see. It edits the same draft as
 * the technical fields, so the two views can never disagree.
 */

/** Scopes a person meets, in plain words. Unlisted scopes stay technical. */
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

/**
 * Adds or removes one permission. A new one admits the app's current
 * audience; when the rules differ per permission it admits nobody until a
 * role is chosen, the same as a new technical scope.
 */
export function withScope(
  draft: RegistrationDraft,
  scope: string,
  on: boolean,
): RegistrationDraft {
  const audience = audienceOf(draft);
  const policy = effectivePolicy(draft);
  const names = scopeNames(draft.scopes).filter((name) => name !== scope);
  if (on) names.push(scope);
  return {
    ...draft,
    scopes: names.join(" "),
    scopeRoles: on
      ? [...policy, { scope, roles: rolesOf(audience) }]
      : policy.filter((row) => row.scope !== scope),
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

export function otherScopes(scopes: string): string[] {
  return scopeNames(scopes).filter(
    (scope) => !PLAIN_SCOPES.some((plain) => plain.scope === scope),
  );
}
