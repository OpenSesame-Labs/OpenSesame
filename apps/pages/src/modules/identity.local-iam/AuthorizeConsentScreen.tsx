import {
  type LocalAuthorizationRequest,
  parseLocalAuthorizationRequest,
} from "@opensesame/static-auth";
import { useEffect, useMemo, useRef } from "react";
import { Link, useLocation } from "react-router";
import { FailureNotice } from "../../components/FailureNotice.js";
import { FormCommit } from "../../components/FormCommit.js";
import { IconKey } from "../../components/IconKey.js";
import { IconPasskey, IconSignOut, IconX } from "../../components/Icons.js";
import { firstControl, keyboardIsIdle, landFocus } from "../../lib/focus.js";
import { useVault } from "../../lib/vault/hooks.js";
import { useLocalConsent } from "../../screens/useLocalConsent.js";

export function LocalAuthorize() {
  const { search } = useLocation();
  const { tomb } = useVault();
  const request = useMemo(() => {
    try {
      return parseLocalAuthorizationRequest(search);
    } catch {
      return null;
    }
  }, [search]);
  if (!request)
    return (
      <section className="panel" aria-label="Application sign-in">
        <div className="panel__head">
          <h1>Invalid application request</h1>
        </div>
        <div className="panel__body">
          <FailureNotice
            id="local-authorize:request"
            title="Invalid application request"
            message="Start sign-in again from the registered application."
          />
          <Link to="/identity?view=applications">Manage applications</Link>
        </div>
      </section>
    );
  return (
    <LocalConsent key={`${tomb}:${search}`} tomb={tomb} request={request} />
  );
}

function LocalConsent({
  tomb,
  request,
}: {
  tomb: string;
  request: LocalAuthorizationRequest;
}) {
  const model = useLocalConsent(tomb, request);
  return (
    <section
      className="panel"
      aria-label="Application sign-in"
      aria-busy={model.busy}
    >
      <div className="panel__head">
        <h1>
          {request.agent ? "Authorize agent access to" : "Sign in to"}{" "}
          {model.application || "an application"}
        </h1>
      </div>
      <div className="panel__body">
        <p>
          Requesting site:{" "}
          <code className="identity-ref">
            {new URL(request.redirectUri).origin}
          </code>
        </p>
        <details>
          <summary>Exact callback address</summary>
          <p className="identity-ref">{request.redirectUri}</p>
        </details>
        {model.agent ? (
          <div>
            <p>
              Agent requesting access: <strong>{model.agent.name}</strong>
            </p>
            <details>
              <summary>Agent identity and enrolled key</summary>
              <p className="identity-ref">{model.agent.id}</p>
              <p className="identity-ref">{model.agentKeyId}</p>
            </details>
          </div>
        ) : null}
        <p>
          Requested permissions: <code>{request.scopes.join(" ")}</code>
        </p>
        <p className="hint">Shares no vault contents.</p>
        <FailureNotice
          id="local-authorize:consent"
          title="Application sign-in"
          message={model.error}
        />
        {!model.loaded && !model.error ? (
          <output>Reading application registration…</output>
        ) : null}
        <ConsentControls model={model} />
      </div>
    </section>
  );
}

function connectionStatus({
  status,
  session,
  agent,
}: ReturnType<typeof useLocalConsent>): string {
  if (status === "active") return "Application connected.";
  if (status === "closed") return "Connection ended.";
  if (status === "approved") return "Finishing sign-in…";
  if (status === "waiting")
    return agent ? "Waiting for agent proof…" : "Waiting for application…";
  return session ? "Passkey verified." : "Verify to continue.";
}

function ConsentControls({
  model,
}: {
  model: ReturnType<typeof useLocalConsent>;
}) {
  const root = useRef<HTMLDivElement>(null);
  const { busy, loaded, status } = model;
  useEffect(() => {
    if (loaded && !busy && keyboardIsIdle())
      landFocus(firstControl(root.current));
  });
  const terminal =
    status === "closed" || status === "active" || status === "approved";
  return (
    <div ref={root}>
      {loaded && !terminal ? <ConsentForm model={model} /> : null}
      <p className="hint">
        <output aria-label="Application connection status">
          {connectionStatus(model)}
        </output>
      </p>
      {status === "active" ? (
        <div className="actions">
          <button
            type="button"
            className="icon-btn"
            onClick={model.close}
            aria-label="End application session"
            title="End application session"
          >
            <IconSignOut size={17} />
          </button>
        </div>
      ) : null}
      {status === "closed" ? (
        <Link to="/identity?view=applications">Manage applications</Link>
      ) : null}
    </div>
  );
}

function ConsentForm({ model }: { model: ReturnType<typeof useLocalConsent> }) {
  const { session, busy, status } = model;
  return (
    <>
      <div className="field">
        <label className="label" htmlFor="local-consent-person">
          {model.agent ? "Approving person" : "Person"}
        </label>
        <select
          id="local-consent-person"
          value={model.person}
          disabled={busy || session !== null}
          onChange={(event) => model.setPerson(event.target.value)}
        >
          <option value="">Choose a local person</option>
          {model.people.map((person) => (
            <option key={person.id} value={person.id}>
              {person.name}
            </option>
          ))}
        </select>
      </div>
      {model.people.length === 0 ? (
        <p>
          {model.agent
            ? "In Identity, add an active owner or admin to this app’s organization before approving access."
            : "In Identity, add an active member to this app’s organization before signing in."}
        </p>
      ) : null}
      <FormCommit
        label={
          session
            ? model.agent
              ? "Allow agent access"
              : "Allow application"
            : busy
              ? "Verifying passkey…"
              : "Verify with passkey"
        }
        icon={session ? undefined : <IconPasskey size={18} />}
        disabled={
          session
            ? busy || status !== "connected"
            : busy || !model.person || status !== "connected"
        }
        onClick={() => void model.run(Boolean(session))}
      >
        <IconKey label="Deny" disabled={busy} onClick={() => void model.deny()}>
          <IconX size={16} />
        </IconKey>
      </FormCommit>
    </>
  );
}
