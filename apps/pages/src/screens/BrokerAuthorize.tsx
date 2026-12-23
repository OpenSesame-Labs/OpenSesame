/**
 * Broker authorize popup — ADR 0034 / federated-signin.md §2.
 * Runs without unlocking the vault: the federation session lives in web
 * storage (see `saveSession`), never inside the encrypted vault.
 */

import {
  FederationError,
  type UpstreamIdentity,
  beginSignIn,
  clearSession,
  defaultUpstream,
  displayName,
  loadSession,
} from "@opensesame/app-core/lib/federation.js";
import { chosenUpstream } from "@opensesame/app-core/lib/setup.js";
import {
  type BrokerRequest,
  approveConsent,
  buildErrorMessage,
  buildSuccessMessage,
  consentCovers,
  consentFor,
  deliverToRp,
  domainFilterDenialMessage,
  originMayUseBroker,
  parseBrokerRequest,
  touchConsent,
} from "@opensesame/app-core/lib/site-broker.js";
import { releasedScope } from "@opensesame/app-core/lib/site-broker-records.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { GateHelpSeat } from "../tutorial/gate-seat.js";
import { useGuideTarget } from "../tutorial/registry/react.jsx";
import { useSupportRoute } from "../tutorial/session.js";
import "./door.css";
import "./broker.css";
import { FailureNotice } from "../components/FailureNotice.js";

type Phase =
  | { kind: "invalid"; error: string; detail: string; state?: string }
  | { kind: "loading" }
  | { kind: "blocked"; request: BrokerRequest; detail: string }
  | { kind: "sign_in"; request: BrokerRequest }
  | { kind: "consent"; request: BrokerRequest; identity: UpstreamIdentity }
  | { kind: "busy"; label: string }
  | { kind: "done"; via: string }
  | { kind: "error"; message: string };

/**
 * The provider this person chose. A site's visitor may never have opened a
 * vault here and has chosen none, so the compiled-in one answers for them.
 */
const upstreamForSite = () => chosenUpstream() ?? defaultUpstream();

/** What the site learns, for each thing it asked for or is sent. */
const LEARNS = new Map([
  ["openid", "that it is you when you come back"],
  ["profile", "your name and picture"],
  ["email", "your email address"],
  ["phone", "your phone number"],
  ["address", "your postal address"],
]);

function learns(scope: string): string[] {
  return scope
    .split(/\s+/)
    .filter(Boolean)
    .map((name) => LEARNS.get(name) ?? name);
}

function resumePath(request: BrokerRequest): string {
  const params = new URLSearchParams({
    client_id: request.clientId,
    origin: request.origin,
    state: request.state,
    scope: request.scope,
    profile: "pages_passthrough_loopback",
  });
  return `/broker/authorize?${params.toString()}`;
}

/**
 * A failed phase, told twice: `said` on the card, for the person who came to
 * sign in, and `message` in the tray, with what the site's maker needs.
 */
function brokerFailure(
  phase: Phase,
): { title: string; message: string; said: string } | null {
  if (phase.kind === "invalid") {
    return {
      title: "Invalid request",
      message: `${phase.error} — ${phase.detail}`,
      said: "The site that sent you here did not ask in a way that is safe to answer. Nothing was shared. Go back to the site and try again, or tell the people who run it.",
    };
  }
  if (phase.kind === "blocked") {
    return {
      title: "Domain not allowed",
      message: `${phase.request.origin} — ${phase.detail}`,
      said: `Your rules do not allow signing in to ${phase.request.origin}. Nothing was shared.`,
    };
  }
  if (phase.kind === "error") {
    return {
      title: "Sign-in failed",
      message: phase.message,
      said: phase.message,
    };
  }
  return null;
}

export function BrokerAuthorize() {
  useSupportRoute("/broker/authorize");
  const mainRef = useGuideTarget<HTMLElement>("broker.consent");
  const [searchParams] = useSearchParams();
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });

  const parsed = useMemo(
    () => parseBrokerRequest(searchParams.toString()),
    [searchParams],
  );

  const released = useRef(false);

  const release = useCallback(
    (request: BrokerRequest, session: UpstreamIdentity, remember: boolean) => {
      if (released.current) return;
      released.current = true;
      if (remember) {
        approveConsent(request.origin, releasedScope(request.scope, session));
      } else {
        touchConsent(request.origin);
      }
      const message = buildSuccessMessage(request, session);
      const via = deliverToRp(message, request.origin, {
        redirectUri: searchParams.get("redirect_uri"),
      });
      setPhase({
        kind: "done",
        via:
          via === "postMessage"
            ? "Sent to the site. You can close this window."
            : "Could not reach the site window. Close this tab and try again from the site.",
      });
    },
    [searchParams],
  );

  const deny = useCallback(
    (request: BrokerRequest) => {
      const message = buildErrorMessage(
        request.state,
        "consent_denied",
        "You refused this origin.",
      );
      deliverToRp(message, request.origin, {
        redirectUri: searchParams.get("redirect_uri"),
      });
      setPhase({ kind: "done", via: "Denied. You can close this window." });
    },
    [searchParams],
  );

  useEffect(() => {
    if (!parsed.ok) {
      setPhase({
        kind: "invalid",
        error: parsed.error,
        detail: parsed.detail,
        state: new URLSearchParams(searchParams).get("state") ?? undefined,
      });
      return;
    }

    const request = parsed.request;

    if (!originMayUseBroker(request.origin)) {
      const detail = domainFilterDenialMessage(request.origin);
      const message = buildErrorMessage(
        request.state,
        "registration_required",
        detail,
      );
      deliverToRp(message, request.origin, {
        redirectUri: searchParams.get("redirect_uri"),
        close: false,
      });
      setPhase({ kind: "blocked", request, detail });
      return;
    }

    const session = loadSession();

    if (!session) {
      setPhase({ kind: "sign_in", request });
      return;
    }

    const prior = consentFor(request.origin);
    if (consentCovers(prior, releasedScope(request.scope, session))) {
      touchConsent(request.origin);
      release(request, session, false);
      return;
    }

    setPhase({ kind: "consent", request, identity: session });
  }, [parsed, release, searchParams]);

  const startUpstream = async (request: BrokerRequest) => {
    setPhase({ kind: "busy", label: "Opening sign-in…" });
    try {
      const upstream = upstreamForSite();
      await beginSignIn(upstream, {
        scope: request.scope.includes("openid")
          ? request.scope
          : `openid ${request.scope}`.trim(),
        returnTo: resumePath(request),
      });
    } catch (error) {
      const message =
        error instanceof FederationError
          ? error.message
          : error instanceof Error
            ? error.message
            : "Sign-in failed.";
      setPhase({ kind: "error", message });
    }
  };

  const failure = brokerFailure(phase);

  return (
    <div className="broker">
      <header className="broker__head">
        <div className="broker__bar">
          <p className="broker__brand">OpenSesame</p>
          <GateHelpSeat />
        </div>
        <h1>Sign in to another site</h1>
      </header>

      <FailureNotice
        id="broker:authorize"
        title={failure?.title ?? ""}
        message={failure?.message}
      />

      <main ref={mainRef} className="broker__main">
        {phase.kind === "loading" ? (
          <p className="broker__status">Checking request…</p>
        ) : null}

        {/* What went wrong, in words, on the card that stands for the request;
            the site's own fault is spelled out by the notice in the tray. */}
        {failure ? (
          <div className="broker__card">
            <h2>{failure.title}</h2>
            <p>{failure.said}</p>
          </div>
        ) : null}

        {phase.kind === "busy" ? (
          <p className="broker__status">{phase.label}</p>
        ) : null}

        {phase.kind === "done" ? (
          <div className="broker__card">
            <h2>Done</h2>
            <p>{phase.via}</p>
          </div>
        ) : null}

        {phase.kind === "sign_in" ? (
          <div className="broker__card">
            <h2>Sign in first</h2>
            <p>
              <code className="broker__origin">{phase.request.origin}</code>{" "}
              asked OpenSesame who you are. Sign in with{" "}
              {upstreamForSite().accountKind}, then choose what to tell it.
              Nothing is sent before you agree.
            </p>
            <button
              type="button"
              className="broker__btn"
              onClick={() => void startUpstream(phase.request)}
            >
              Continue with {upstreamForSite().accountKind}
            </button>
          </div>
        ) : null}

        {phase.kind === "consent" ? (
          <div className="broker__card">
            <h2>Allow this site?</h2>
            <p>
              Signed in as <strong>{displayName(phase.identity)}</strong>.
            </p>
            <p>
              <code className="broker__origin">{phase.request.origin}</code>{" "}
              will learn:
            </p>
            <ul>
              {learns(releasedScope(phase.request.scope, phase.identity)).map(
                (text) => (
                  <li key={text}>{text}</li>
                ),
              )}
            </ul>
            <p>
              Next time, OpenSesame will sign you in to this site without
              asking.
            </p>
            <button
              type="button"
              className="plain-key"
              onClick={() => release(phase.request, phase.identity, true)}
            >
              Allow
            </button>
            <button
              type="button"
              className="broker__link"
              onClick={() => deny(phase.request)}
            >
              Don’t allow
            </button>
            <button
              type="button"
              className="broker__link"
              onClick={() => {
                clearSession();
                setPhase({ kind: "sign_in", request: phase.request });
              }}
            >
              Use a different account
            </button>
          </div>
        ) : null}
      </main>
    </div>
  );
}
