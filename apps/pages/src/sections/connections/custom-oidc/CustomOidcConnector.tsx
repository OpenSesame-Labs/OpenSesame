import {
  type OidcDeviceAuthorization,
  type OidcPending,
  type OidcTokens,
  beginOidcLogin,
  completeOidcLogin,
  discoverOidc,
  oidcConnectorItem,
} from "@opensesame/app-core/lib/custom-oidc.js";
import { useState } from "react";
import { Link } from "react-router";
import { FormCommit } from "../../../components/FormCommit.js";
import { IconKey } from "../../../components/IconKey.js";
import {
  IconChevronLeft,
  IconLock,
  IconPhone,
  IconPlus,
} from "../../../components/Icons.js";
import { StatusMark } from "../../../components/StatusMark.js";
import { useVaultStore } from "../../../lib/vault/hooks.js";
import { useOptionalGuideTarget } from "../../../tutorial/registry/react.jsx";
import { useConnectedTarget } from "../SettingsPageHeader.js";
import {
  startOidcDeviceAuthorization,
  useCustomOidcConfig,
} from "./custom-oidc-editor.js";

function useCustomOidcEditor() {
  const store = useVaultStore();
  const { config, set, setConfig } = useCustomOidcConfig();
  const [pending, setPending] = useState<OidcPending | null>(null);
  const [device, setDevice] = useState<OidcDeviceAuthorization | null>(null);
  const [callback, setCallback] = useState("");
  const [tokens, setTokens] = useState<OidcTokens | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  async function discover() {
    setBusy(true);
    setFailure(null);
    try {
      const found = await discoverOidc(config.issuer);
      setConfig((current) => ({ ...current, ...found }));
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Discovery failed");
    } finally {
      setBusy(false);
    }
  }

  async function start() {
    setBusy(true);
    setFailure(null);
    try {
      const started = await beginOidcLogin(config);
      setPending(started.pending);
      setCallback("");
      window.open(started.url, "_blank", "noopener,noreferrer");
    } catch (error) {
      setFailure(
        error instanceof Error ? error.message : "Could not start OIDC",
      );
    } finally {
      setBusy(false);
    }
  }

  async function finish() {
    if (!pending) return;
    setBusy(true);
    setFailure(null);
    try {
      const received = await completeOidcLogin(pending, callback);
      setTokens(received);
      await store.addItems([oidcConnectorItem(config, received)]);
      setSaved(true);
      setPending(null);
    } catch (error) {
      setFailure(
        error instanceof Error ? error.message : "OIDC exchange failed",
      );
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    setFailure(null);
    try {
      await store.addItems([oidcConnectorItem(config, tokens ?? undefined)]);
      setSaved(true);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }

  return {
    config,
    set,
    pending,
    device,
    startDevice: () =>
      startOidcDeviceAuthorization(config, store, {
        setBusy,
        setFailure,
        setDevice,
        setTokens,
        setSaved,
      }),
    callback,
    setCallback,
    failure,
    busy,
    saved,
    signedIn: tokens !== null,
    discover,
    start,
    finish,
    save,
  };
}

type CustomOidcEditor = ReturnType<typeof useCustomOidcEditor>;

function OidcEndpointFields({ editor }: { editor: CustomOidcEditor }) {
  const { config, set, busy, discover } = editor;
  return (
    <>
      <div className="field">
        <label htmlFor="oidc-issuer">Issuer URL</label>
        <input
          id="oidc-issuer"
          value={config.issuer}
          placeholder="https://accounts.example.com"
          onChange={(event) => set("issuer", event.target.value)}
        />
      </div>
      <button
        type="button"
        className="btn btn--sm"
        disabled={busy}
        onClick={() => void discover()}
      >
        Discover endpoints
      </button>
      <div className="field">
        <label htmlFor="oidc-authorization">Authorization endpoint</label>
        <input
          id="oidc-authorization"
          value={config.authorizationEndpoint}
          onChange={(event) => set("authorizationEndpoint", event.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="oidc-token">Token endpoint</label>
        <input
          id="oidc-token"
          value={config.tokenEndpoint}
          onChange={(event) => set("tokenEndpoint", event.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="oidc-jwks">JWKS URI</label>
        <input
          id="oidc-jwks"
          value={config.jwksUri}
          onChange={(event) => set("jwksUri", event.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="oidc-device">Device authorization endpoint</label>
        <input
          id="oidc-device"
          value={config.deviceAuthorizationEndpoint ?? ""}
          onChange={(event) =>
            set("deviceAuthorizationEndpoint", event.target.value)
          }
        />
      </div>
    </>
  );
}

function OidcClientFields({ editor }: { editor: CustomOidcEditor }) {
  const { config, set } = editor;
  return (
    <>
      <div className="field">
        <label htmlFor="oidc-client">Client ID</label>
        <input
          id="oidc-client"
          value={config.clientId}
          onChange={(event) => set("clientId", event.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="oidc-secret">Client secret</label>
        <input
          id="oidc-secret"
          type="password"
          value={config.clientSecret}
          onChange={(event) => set("clientSecret", event.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="oidc-callback">Callback URL</label>
        <input
          id="oidc-callback"
          value={config.callbackUrl}
          placeholder="https://your-tunnel.example/oidc/callback"
          onChange={(event) => set("callbackUrl", event.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="oidc-relay">Token relay URL (optional)</label>
        <input
          id="oidc-relay"
          value={config.tokenRelayUrl}
          placeholder="https://relay.example/oidc/token"
          title="A relay you control performs the token exchange, so the client secret stays off this device."
          onChange={(event) => set("tokenRelayUrl", event.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="oidc-scopes">Scopes</label>
        <input
          id="oidc-scopes"
          value={config.scopes.join(" ")}
          onChange={(event) =>
            set("scopes", event.target.value.split(/\s+/u).filter(Boolean))
          }
        />
      </div>
    </>
  );
}

function OidcTokenAuthentication({ editor }: { editor: CustomOidcEditor }) {
  const { config, set } = editor;
  return (
    <>
      <div className="field">
        <label htmlFor="oidc-auth">Token endpoint authentication</label>
        <select
          id="oidc-auth"
          value={config.tokenAuth}
          onChange={(event) => {
            const value = event.target.value;
            if (
              value === "none" ||
              value === "client_secret_basic" ||
              value === "client_secret_post"
            )
              set("tokenAuth", value);
          }}
        >
          <option value="none">Public client (PKCE)</option>
          <option value="client_secret_basic">
            Client secret in HTTP Basic
          </option>
          <option value="client_secret_post">
            Client secret in request body
          </option>
        </select>
      </div>
    </>
  );
}

function OidcActions({ editor }: { editor: CustomOidcEditor }) {
  const {
    config,
    busy,
    start,
    device,
    startDevice,
    save,
    pending,
    callback,
    setCallback,
    finish,
    failure,
    saved,
    signedIn,
  } = editor;
  return (
    <>
      <FormCommit
        label="Start sign-in"
        busy={busy}
        disabled={busy}
        icon={<IconPlus size={18} />}
        onClick={() => void start()}
      >
        <IconKey
          label="Save encrypted"
          disabled={busy}
          onClick={() => void save()}
        >
          <IconLock size={16} />
        </IconKey>
        {config.deviceAuthorizationEndpoint ? (
          <IconKey
            label="Use device code"
            disabled={busy}
            onClick={() => void startDevice()}
          >
            <IconPhone size={16} />
          </IconKey>
        ) : null}
      </FormCommit>
      {device ? (
        <output className="note note--ok">
          Open {device.verificationUri} and enter{" "}
          <strong>{device.userCode}</strong>. Waiting for approval…
        </output>
      ) : null}
      {pending ? (
        <div className="field">
          <label htmlFor="oidc-callback-result">Paste the callback URL</label>
          <input
            id="oidc-callback-result"
            value={callback}
            onChange={(event) => setCallback(event.target.value)}
          />
          <button
            type="button"
            className="btn btn--sm"
            disabled={busy || !callback}
            onClick={() => void finish()}
          >
            Complete exchange
          </button>
        </div>
      ) : null}
      {failure ? <StatusMark tone="err" label={failure} /> : null}
      {saved ? <SavedMark signedIn={signedIn} /> : null}
    </>
  );
}

/**
 * The sealed configuration. It says the connection is made only once a
 * sign-in returned tokens: saving a configuration alone asks the provider
 * nothing.
 */
function SavedMark({ signedIn }: { signedIn: boolean }) {
  const ref = useConnectedTarget<HTMLSpanElement>(signedIn);
  return (
    <span ref={ref}>
      <StatusMark tone="ok" label="Sealed in the vault" />
    </span>
  );
}

export function CustomOidcConnector() {
  const editor = useCustomOidcEditor();
  const pageRef = useOptionalGuideTarget<HTMLElement>("connections.page");
  const { config, set } = editor;
  return (
    <div className="section__inner conn-settings">
      <Link className="conn-back" to="/connections">
        <IconChevronLeft size={16} /> Connections
      </Link>
      <header className="conn-settings__head" ref={pageRef}>
        <div className="conn-settings__title">
          <h1>Custom OIDC connector</h1>
          <p>
            Register an OIDC application with your provider, then keep its
            configuration sealed in this vault.
          </p>
        </div>
      </header>
      <div className="panel">
        <div className="panel__body">
          <div className="field">
            <label htmlFor="oidc-name">Connection name</label>
            <input
              id="oidc-name"
              value={config.name}
              onChange={(event) => set("name", event.target.value)}
            />
          </div>
          <OidcEndpointFields editor={editor} />
          <OidcClientFields editor={editor} />
          <OidcTokenAuthentication editor={editor} />
          <OidcActions editor={editor} />
        </div>
      </div>
    </div>
  );
}
