import { IconX } from "../components/Icons.js";
/**
 * Broker authorize popup — ADR 0034 / federated-signin.md §2.
 * Runs without unlocking the vault: the federation session lives in web
 * storage (see `saveSession`), never inside the encrypted vault.
 */

import {
  type UpstreamIdentity,
  beginSignIn,
  clearSession,
  defaultUpstream,
  displayName,
  loadSession,
} from "@opensesame/app-core/lib/federation.js";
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
  | { kind: "invalid" }
  | { kind: "loading" }
  | { kind: "blocked"; request: BrokerRequest }
  | { kind: "sign_in"; request: BrokerRequest }
  | { kind: "consent"; request: BrokerRequest; identity: UpstreamIdentity }
  | { kind: "busy"; label: string }
  | { kind: "done"; via: string }
  | { kind: "error" };

/**
 * Always the compiled-in broker, never the provider chosen for the vault: the
 * site checks the assertion against that one issuer (`packages/static-auth`,
 * `passthrough.ts`) and would refuse anybody else's after the sign-in was done.
 */
const upstreamForSite = () => defaultUpstream();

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

/** The card and the notice give the same next step. */
function brokerFailure(
  phase: Phase,
): { title: string; message: string } | null {
  if (phase.kind === "invalid") {
    return {
      title: "Invalid request",
      message:
        "Nothing was shared. Go back to the site and try signing in again.",
    };
  }
  if (phase.kind === "blocked") {
    return {
      title: "Site blocked",
      message: `Your rules block sign-in to ${phase.request.origin}. Nothing was shared.`,
    };
  }
  if (phase.kind === "error") {
    return {
      title: "Sign-in failed",
      message: "Couldn’t open sign-in. Go back to the site and try again.",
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
      setPhase({ kind: "invalid" });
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
      setPhase({ kind: "blocked", request });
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
    } catch {
      setPhase({ kind: "error" });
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

        {failure ? (
          <div className="broker__card">
            <h2>{failure.title}</h2>
            <p>{failure.message}</p>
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
              wants to know who you are. You choose what to share after signing
              in.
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
              className="icon-btn"
              onClick={() => deny(phase.request)}
              aria-label="Don’t allow"
              title="Don’t allow"
            >
              <IconX size={17} />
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
