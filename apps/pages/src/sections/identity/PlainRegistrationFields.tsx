import type { LocalDirectory } from "@opensesame/app-core/lib/local-directory.js";
import { OrganizationField } from "./LocalApplicationFields.js";
import type { RegistrationDraft } from "./registration-draft.js";
import {
  AUDIENCES,
  PLAIN_SCOPES,
  audienceOf,
  otherScopes,
  redirectLines,
  scopeNames,
  withAudience,
  withReturnAddress,
  withScope,
} from "./registration-plain.js";

/**
 * The default, non-technical view of an application registration: which
 * organization uses the app, who in it may sign in, where sign-in returns,
 * and what the app may see. The technical fields edit the same draft.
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
  const names = scopeNames(draft.scopes);
  const others = otherScopes(draft.scopes);
  return (
    <>
      <OrganizationField
        id={id}
        organizations={organizations}
        value={draft.organizationId}
        onChange={(organizationId) => onChange({ ...draft, organizationId })}
      />
      <fieldset>
        <legend
          title={
            audience === null
              ? "Rules differ per permission in Technical settings; choosing one here replaces them."
              : "Applies to every permission the app asks for."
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
      <fieldset>
        <legend
          title={
            others.length > 0
              ? `Also asks for ${others.join(", ")}; change these in Technical settings.`
              : undefined
          }
        >
          What the app can see
        </legend>
        {PLAIN_SCOPES.map((plain) => (
          <label key={plain.scope} className="check">
            <input
              type="checkbox"
              checked={names.includes(plain.scope)}
              disabled={plain.scope === "openid"}
              aria-describedby={`${id}-scope-${plain.scope}`}
              onChange={(event) =>
                onChange(withScope(draft, plain.scope, event.target.checked))
              }
            />
            <span>{plain.title}</span>
            <span className="hint" id={`${id}-scope-${plain.scope}`}>
              {plain.detail}
            </span>
          </label>
        ))}
      </fieldset>
    </>
  );
}
