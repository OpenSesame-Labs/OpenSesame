import {
  APPLICATION_ROLES,
  type LocalScopeRoles,
  defaultScopeRoles,
} from "@opensesame/app-core/lib/local-application-policy.js";
import type { LocalDirectory } from "@opensesame/app-core/lib/local-directory.js";
import type { OrganizationRole } from "@opensesame/os-domain";
import { FailureNotice } from "../../components/FailureNotice.js";
import { StatusMark } from "../../components/StatusMark.js";
import type { RegistrationDraft } from "./registration-draft.js";

const TOO_MANY_SCOPES = "Use at most 32 scopes.";

export function ScopeRolesField({
  applicationId,
  scopes,
  value,
  onChange,
}: {
  /** Keys the tray notice, so two applications never share one. */
  applicationId: string;
  scopes: string;
  value: LocalScopeRoles[];
  onChange: (value: LocalScopeRoles[]) => void;
}) {
  const names = [...new Set(scopes.trim().split(/\s+/).filter(Boolean))];
  const tooMany = names.length > 32;
  const policy = defaultScopeRoles(tooMany ? [] : names).map(
    (fallback) => value.find((row) => row.scope === fallback.scope) ?? fallback,
  );
  return (
    <>
      <FailureNotice
        id={`identity:application-scopes:${applicationId}`}
        title="Scopes"
        message={tooMany ? TOO_MANY_SCOPES : null}
      />
      {tooMany ? (
        <StatusMark tone="err" label={TOO_MANY_SCOPES} />
      ) : (
        <ScopeRolesRows policy={policy} onChange={onChange} />
      )}
    </>
  );
}

function ScopeRolesRows({
  policy,
  onChange,
}: {
  policy: LocalScopeRoles[];
  onChange: (value: LocalScopeRoles[]) => void;
}) {
  return (
    <fieldset>
      <legend title="Unchecked roles are denied, including owners. New custom scopes allow nobody until selected. Sign-in still requires explicit consent.">
        Roles allowed per scope
      </legend>
      {policy.map((entry) => (
        <fieldset key={entry.scope} className="field">
          <legend>{entry.scope}</legend>
          <div className="actions">
            {APPLICATION_ROLES.map((role) => (
              <label key={role}>
                <input
                  type="checkbox"
                  checked={entry.roles.includes(role)}
                  aria-label={`${entry.scope}: ${role}`}
                  onChange={(event) =>
                    onChange(
                      policy.map((row) =>
                        row.scope !== entry.scope
                          ? row
                          : {
                              scope: row.scope,
                              roles: event.target.checked
                                ? [...row.roles, role]
                                : row.roles.filter((held) => held !== role),
                            },
                      ),
                    )
                  }
                />{" "}
                {role}
              </label>
            ))}
          </div>
        </fieldset>
      ))}
    </fieldset>
  );
}

export function OrganizationField({
  id,
  organizations,
  value,
  onChange,
}: {
  id: string;
  organizations: LocalDirectory["entries"];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <>
      <div className="field">
        <label className="label" htmlFor={`${id}-org`}>
          Organization
        </label>
        <select
          id={`${id}-org`}
          required
          value={value}
          onChange={(event) => onChange(event.target.value)}
        >
          <option value="">Select an organization</option>
          {organizations.map((org) => (
            <option key={org.id} value={org.id}>
              {org.name}
            </option>
          ))}
        </select>
      </div>
      {organizations.length === 0 ? (
        <p className="hint">No organizations yet.</p>
      ) : null}
    </>
  );
}

/**
 * The default, non-technical view of an application registration: which
 * organization uses the app, who in it may sign in, and where sign-in returns.
 * The technical fields edit the same draft, including scopes.
 */
export function PlainRegistrationFields({
  id,
  draft,
  organizations,
  onChange,
}: {
  id: string;
  draft: RegistrationDraft;
  organizations: LocalDirectory["entries"];
  onChange: (draft: RegistrationDraft) => void;
}) {
  const audience = audienceOf(draft);
  const [address = "", ...more] = redirectLines(draft.redirects);
  const extraCallbacks = more.filter((line) => line.trim()).length;
  return (
    <>
      <OrganizationField
        id={id}
        organizations={organizations}
        value={draft.organizationId}
        onChange={(organizationId) => onChange({ ...draft, organizationId })}
      />
      {/* The choice sets sign-in alone; other permissions keep their rules. */}
      <fieldset className="registration-audience" disabled={audience === null}>
        <legend
          title={
            audience === null
              ? "Sign-in rules are custom. Change them in Technical settings."
              : "Sets who may sign in. Other permissions keep their own rules in Technical settings."
          }
        >
          Who can sign in
        </legend>
        {AUDIENCES.map((preset) => (
          <label key={preset.value} className="check">
            <input
              type="radio"
              name={`${id}-audience`}
              checked={audience === preset.value}
              onChange={() => onChange(withAudience(draft, preset.value))}
            />
            {preset.label}
          </label>
        ))}
      </fieldset>
      <div className="field">
        <label className="label" htmlFor={`${id}-return`}>
          Return address after sign-in
        </label>
        <input
          id={`${id}-return`}
          type="text"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://app.example.com/callback"
          title={
            extraCallbacks > 0
              ? `The exact web address the app gives you for sign-in. ${extraCallbacks} more in Technical settings.`
              : "The exact web address the app gives you for sign-in."
          }
          value={address}
          onChange={(event) =>
            onChange(withReturnAddress(draft, event.target.value))
          }
        />
      </div>
    </>
  );
}

/**
 * The plain-language reading of a registration draft: who may use the app
 * and where sign-in returns. It edits the same draft as the technical fields,
 * so the two views can never disagree.
 */

/**
 * Plain names for scopes, for reading a registration back. Local sign-in
 * issues `openid` alone, so the plain view offers no scope toggles, and a
 * read-back names any other scope as asked for, never as shared.
 */
export const PLAIN_SCOPES: readonly { scope: string; title: string }[] = [
  { scope: "openid", title: "who you are" },
  { scope: "profile", title: "your name" },
  { scope: "email", title: "your email address" },
  { scope: "offline_access", title: "staying signed in" },
];

/** What a registration's scopes give the app through local sign-in. */
export function plainScopes(scopes: readonly string[]): string {
  const shared = "Who you are, as an ID only this app can use.";
  const asked = scopes
    .filter((scope) => scope !== "openid")
    .map(
      (scope) =>
        PLAIN_SCOPES.find((plain) => plain.scope === scope)?.title ?? scope,
    );
  return asked.length
    ? `${shared} It also asks for ${asked.join(", ")}, which local sign-in does not share.`
    : shared;
}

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
 * Who may sign in: the roles on `openid`, when they match a preset; `null`
 * when they are custom (only the technical view can show them).
 */
export function audienceOf(draft: RegistrationDraft): Audience | null {
  const signIn = effectivePolicy(draft).find((row) => row.scope === "openid");
  if (!signIn) return null;
  return (
    AUDIENCES.find((preset) => sameRoles(preset.roles, signIn.roles))?.value ??
    null
  );
}

function rolesOf(audience: Audience): OrganizationRole[] {
  return [
    ...(AUDIENCES.find((preset) => preset.value === audience)?.roles ?? []),
  ];
}

/**
 * Sets who may sign in, on `openid` alone. Every other permission keeps its
 * own rule, so the plain choice can never widen what an app may read.
 */
export function withAudience(
  draft: RegistrationDraft,
  audience: Audience,
): RegistrationDraft {
  return {
    ...draft,
    scopeRoles: effectivePolicy(draft).map((row) =>
      row.scope === "openid"
        ? { scope: row.scope, roles: rolesOf(audience) }
        : row,
    ),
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
