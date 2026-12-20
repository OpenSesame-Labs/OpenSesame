import type { OidcTokenAuth } from "@opensesame/app-core/lib/custom-oidc.js";
import { Link } from "react-router";
import { FormCommit } from "../../../components/FormCommit.js";
import { IconKey } from "../../../components/IconKey.js";
import {
  IconArrowRight,
  IconChevronLeft,
  IconExternal,
  IconLock,
  IconPhone,
  IconSearch,
} from "../../../components/Icons.js";
import { StatusMark } from "../../../components/StatusMark.js";
import { useOptionalGuideTarget } from "../../../tutorial/registry/react.jsx";
import { useConnectedTarget } from "../SettingsPageHeader.js";
import {
  type CustomOidcEditor,
  useCustomOidcEditor,
} from "./custom-oidc-editor.js";

/** A URL input: no capitalisation or correction on a phone. */
export function OidcUrlField({
  id,
  label,
  value,
  placeholder,
  title,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  placeholder?: string;
  title?: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="url"
        inputMode="url"
        spellCheck={false}
        autoCapitalize="off"
        value={value}
        placeholder={placeholder}
        title={title}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

const ENDPOINTS = [
  ["authorizationEndpoint", "oidc-authorization", "Authorization endpoint"],
  ["tokenEndpoint", "oidc-token", "Token endpoint"],
  ["jwksUri", "oidc-jwks", "JWKS URI"],
  ["deviceAuthorizationEndpoint", "oidc-device", "Device endpoint"],
] as const;

/** Step 1: the provider, found from its issuer URL. */
export function OidcProviderStep({ editor }: { editor: CustomOidcEditor }) {
  const { config, set, busy, discover, discovery } = editor;
  const found = ENDPOINTS.filter(([key]) => (config[key] ?? "").trim()).length;
  return (
    <fieldset className="oidc-step">
      <legend className="oidc-step__title">
        <span className="oidc-step__num" aria-hidden="true">
          1
        </span>
        Provider
      </legend>
      <div className="field">
        <label htmlFor="oidc-issuer">Issuer URL</label>
        <div className="field-inline">
          <input
            id="oidc-issuer"
            type="url"
            inputMode="url"
            spellCheck={false}
            autoCapitalize="off"
            value={config.issuer}
            placeholder="https://accounts.example.com"
            title="The provider's issuer. Its endpoints are read from /.well-known/openid-configuration."
            onChange={(event) => set("issuer", event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              void discover();
            }}
          />
          <IconKey
            label="Find endpoints"
            disabled={busy || !config.issuer.trim()}
            onClick={() => void discover()}
          >
            <IconSearch size={16} />
          </IconKey>
        </div>
        {discovery === "found" ? (
          <p className="hint oidc-step__fact">
            <StatusMark tone="ok" label="Endpoints found" />
            Endpoints: {found} of 4
          </p>
        ) : null}
        {discovery === "failed" ? (
          <p className="hint oidc-step__fact">
            <StatusMark tone="err" label="Endpoints not found" />
            Endpoints: enter below
          </p>
        ) : null}
      </div>
      <div className="field">
        <label htmlFor="oidc-name">Name</label>
        <input
          id="oidc-name"
          value={config.name}
          placeholder="accounts.example.com"
          title="Only the label in this vault; the provider never sees it."
          onChange={(event) => set("name", event.target.value)}
        />
      </div>
      <details
        className="conn-client-alt oidc-endpoints"
        open={discovery === "failed" || undefined}
      >
        <summary>Endpoints</summary>
        {ENDPOINTS.map(([key, id, label]) => (
          <OidcUrlField
            key={key}
            id={id}
            label={label}
            value={config[key] ?? ""}
            onChange={(value) => set(key, value)}
          />
        ))}
      </details>
    </fieldset>
  );
}

const CLIENT_TYPES = [
  {
    id: "none",
    label: "Public (PKCE, no secret)",
    title: "The app has no client secret; PKCE protects the exchange.",
  },
  {
    id: "client_secret_post",
    label: "Confidential, secret in body",
    title: "The client secret is sent in the token request body.",
  },
  {
    id: "client_secret_basic",
    label: "Confidential, secret in header",
    title: "The client secret is sent as HTTP Basic authentication.",
  },
] as const satisfies readonly {
  id: OidcTokenAuth;
  label: string;
  title: string;
}[];

function isTokenAuth(value: string): value is OidcTokenAuth {
  return CLIENT_TYPES.some((type) => type.id === value);
}

/** Step 2: the application registered with the provider. */
export function OidcApplicationStep({ editor }: { editor: CustomOidcEditor }) {
  const { config, set, secretNeeded } = editor;
  return (
    <fieldset className="oidc-step">
      <legend className="oidc-step__title">
        <span className="oidc-step__num" aria-hidden="true">
          2
        </span>
        Application
      </legend>
      <OidcUrlField
        id="oidc-callback"
        label="Redirect URI"
        value={config.callbackUrl}
        placeholder="https://your-tunnel.example/oidc/callback"
        title="Register this exact URI with the provider; it receives the sign-in result."
        onChange={(value) => set("callbackUrl", value)}
      />
      <div className="field">
        <label htmlFor="oidc-client">Client ID</label>
        <input
          id="oidc-client"
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          value={config.clientId}
          onChange={(event) => set("clientId", event.target.value)}
        />
      </div>
      <div className="field">
        <span className="label" id="oidc-client-type">
          Client type
        </span>
        <div
          className="conn-git-auth__modes oidc-client-types"
          role="radiogroup"
          aria-labelledby="oidc-client-type"
        >
          {CLIENT_TYPES.map((type) => (
            <label
              key={type.id}
              className="conn-git-auth__mode"
              title={type.title}
            >
              <input
                type="radio"
                name="oidc-token-auth"
                value={type.id}
                checked={config.tokenAuth === type.id}
                onChange={(event) => {
                  if (isTokenAuth(event.target.value))
                    set("tokenAuth", event.target.value);
                }}
              />
              <span>{type.label}</span>
            </label>
          ))}
        </div>
      </div>
      {secretNeeded ? (
        <div className="field">
          <label htmlFor="oidc-secret">Client secret</label>
          <input
            id="oidc-secret"
            type="password"
            autoComplete="off"
            value={config.clientSecret}
            onChange={(event) => set("clientSecret", event.target.value)}
          />
        </div>
      ) : null}
      <details className="conn-client-alt">
        <summary>Advanced</summary>
        <div className="field">
          <label htmlFor="oidc-scopes">Scopes</label>
          <input
            id="oidc-scopes"
            spellCheck={false}
            autoCapitalize="off"
            value={config.scopes.join(" ")}
            title="Space-separated."
            onChange={(event) =>
              set("scopes", event.target.value.split(/\s+/u).filter(Boolean))
            }
          />
        </div>
        <OidcUrlField
          id="oidc-relay"
          label="Token relay URL"
          value={config.tokenRelayUrl}
          placeholder="https://relay.example/oidc/token"
          title="A relay you control performs the token exchange, so the client secret stays off this device."
          onChange={(value) => set("tokenRelayUrl", value)}
        />
      </details>
    </fieldset>
  );
}

/** Step 3: sign in at the provider, then seal the result in the vault. */
export function OidcSignInStep({ editor }: { editor: CustomOidcEditor }) {
  const {
    config,
    busy,
    missing,
    start,
    device,
    startDevice,
    save,
    pending,
    callback,
    setCallback,
    finish,
    saved,
    signedIn,
  } = editor;
  const ready = missing.length === 0;
  const needs = ready ? undefined : `Needs ${missing.join(", ")}`;
  return (
    <fieldset className="oidc-step">
      <legend className="oidc-step__title">
        <span className="oidc-step__num" aria-hidden="true">
          3
        </span>
        Sign in
      </legend>
      <FormCommit
        label="Sign in at the provider"
        busy={busy}
        disabled={busy || !ready}
        disabledReason={needs}
        icon={<IconExternal size={18} />}
        onClick={() => void start()}
      >
        {config.deviceAuthorizationEndpoint ? (
          <IconKey
            label="Sign in with a device code"
            disabled={busy || !config.clientId.trim()}
            onClick={() => void startDevice()}
          >
            <IconPhone size={16} />
          </IconKey>
        ) : null}
        <IconKey
          label="Save without signing in"
          disabled={busy || !config.issuer.trim()}
          onClick={() => void save()}
        >
          <IconLock size={16} />
        </IconKey>
      </FormCommit>
      {needs ? <p className="hint">{needs}</p> : null}
      {device ? (
        <output className="oidc-step__device">
          <span className="hint">{device.verificationUri}</span>
          <strong className="oidc-step__code">{device.userCode}</strong>
        </output>
      ) : null}
      {pending ? (
        <div className="field">
          <label htmlFor="oidc-callback-result">Returned URL</label>
          <div className="field-inline">
            <input
              id="oidc-callback-result"
              type="url"
              spellCheck={false}
              autoCapitalize="off"
              value={callback}
              placeholder={`${config.callbackUrl || "https://…"}?code=…`}
              title="Paste the address the provider sent you back to."
              onChange={(event) => setCallback(event.target.value)}
            />
            <IconKey
              label="Finish sign-in"
              disabled={busy || !callback}
              onClick={() => void finish()}
            >
              <IconArrowRight size={16} />
            </IconKey>
          </div>
        </div>
      ) : null}
      {saved ? <SavedFact signedIn={signedIn} /> : null}
    </fieldset>
  );
}

// Only a sign-in that returned tokens makes the connection; a save asks nothing.
function SavedFact({ signedIn }: { signedIn: boolean }) {
  const ref = useConnectedTarget<HTMLParagraphElement>(signedIn);
  return (
    <p className="hint oidc-step__fact" ref={ref}>
      <StatusMark tone="ok" label="Sealed in the vault" />
      {signedIn ? "Signed in, sealed" : "Sealed"}
    </p>
  );
}

/**
 * Custom OIDC connector: three steps in the order a person does them. Find
 * the provider from its issuer, describe the application registered there,
 * then sign in and seal the result. Endpoints and token plumbing stay folded
 * until discovery cannot fill them or the person asks.
 */
export function CustomOidcConnector() {
  const editor = useCustomOidcEditor();
  const pageRef = useOptionalGuideTarget<HTMLElement>("connections.page");
  return (
    <div className="section__inner conn-settings">
      <Link className="conn-back" to="/connections">
        <IconChevronLeft size={16} /> Connections
      </Link>
      <header className="conn-settings__head" ref={pageRef}>
        <div className="conn-settings__title">
          <h1>Custom OIDC connector</h1>
        </div>
      </header>
      <form
        className="panel"
        aria-label="Custom OIDC connector"
        onSubmit={(event) => event.preventDefault()}
      >
        <div className="panel__body oidc-steps__body">
          <OidcProviderStep editor={editor} />
          <OidcApplicationStep editor={editor} />
          <OidcSignInStep editor={editor} />
        </div>
      </form>
    </div>
  );
}
