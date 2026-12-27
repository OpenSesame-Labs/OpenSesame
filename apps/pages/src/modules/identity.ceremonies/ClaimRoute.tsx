/**
 * `/claim` (ADR 0140 plan step 8): the one route a claim link opens, and a
 * dispatcher. `#token=osc_clm_…` is an ownership claim, reviewed and accepted
 * here over `createClaimCeremony`; `#token=…&key=…` is a drop, opened here
 * too (D2: the recipient's side is always-on — only *sending* a drop is
 * `sharing.drops`); a bearer in the query string is refused. The link left
 * the address before the first paint (`app-core/lib/claims/arrival.ts`, run
 * by `bootCore`); this screen takes what arrived from memory.
 *
 * It never touches the vault (ADR 0140 §2): `gate: "any"`, so on a locked or
 * empty device it opens by itself, with no unlock prompt, and needs only an
 * Identity session — the Connect note and the guest road are on the route.
 * The shell's notifications tray is not mounted there, so every refusal is
 * also the mark on the page, in the model's words.
 *
 * With nothing arrived, the field takes a full claim or drop link, or a bare
 * `osc_clm_…` token. What was pasted is held in memory the same way a link
 * that arrived is, so leaving this page and coming back in the same sitting
 * still has it. The fragment stays scrubbed from the address. Vault is a
 * client-side link: a full load would lock an open vault.
 */

import {
  captureClaimArrivalFromPage,
  forgetClaim,
  peekClaimArrival,
  rememberClaimArrival,
  takeClaimArrival,
} from "@opensesame/app-core/lib/claims/arrival.js";
import { CLAIM_WORDS } from "@opensesame/app-core/lib/claims/ceremony.js";
import type { ClaimArrival } from "@opensesame/app-core/lib/claims/link.js";
import { claimEntry } from "@opensesame/app-core/lib/claims/route-model.js";
import { type RefObject, Suspense, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { MissingPart } from "../../components/VaultShellSkeleton.js";
import { firstControl, keyboardIsIdle, landFocus } from "../../lib/focus.js";
import { lazy } from "../../lib/stale-asset.js";
import { useOnline } from "../../lib/use-online.js";
import { ConnectIdentityNote } from "../../sections/identity/ConnectIdentityNote.js";
import {
  ClaimDone,
  ClaimEntry,
  ClaimPaused,
  ClaimReviewForm,
} from "./ClaimSteps.js";
import { claimHookSeams, useClaimCeremony } from "./useClaimCeremony.js";

const DropClaimScreen = lazy(() =>
  import("./DropClaimScreen.js").then((m) => ({ default: m.DropClaimScreen })),
);

const ClaimDifferentLink = lazy(() =>
  import("./ClaimDifferentLink.js").then((m) => ({
    default: m.ClaimDifferentLink,
  })),
);

/** An ownership claim, step by step; with nothing arrived, a place to paste. */
function ClaimFlow({
  arrival,
  onArrival,
  root,
}: {
  arrival: ClaimArrival;
  onArrival: (next: ClaimArrival) => void;
  root: RefObject<HTMLDivElement | null>;
}) {
  const online = useOnline();
  const view = useClaimCeremony(arrival);
  const { step, tone, busy } = view;
  const said = { tone, words: step.message };
  const { phase } = step;

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new step is the trigger
  useEffect(() => {
    const onLandmark = document.activeElement === root.current?.closest("main");
    if (keyboardIsIdle() || onLandmark) landFocus(firstControl(root.current));
  }, [phase.kind, busy]);

  if (busy && phase.kind === "token") return null;

  if (phase.kind === "open") {
    return (
      <ClaimReviewForm
        open={phase}
        said={said}
        busy={busy}
        online={online}
        onComplete={view.complete}
      />
    );
  }
  if (phase.kind === "done") return <ClaimDone />;
  if (phase.kind === "paused") {
    return (
      <>
        <ClaimPaused
          step={step}
          tone={tone}
          busy={busy}
          onRetry={view.retry}
          onGuest={view.guest}
        />
        {phase.reason === "identity" ? (
          <ConnectIdentityNote
            online={online}
            what="the claims shared with you"
            lockIssuer
          />
        ) : null}
      </>
    );
  }
  return (
    <ClaimEntry
      said={said}
      busy={busy}
      onEntry={(raw) => {
        const entry = claimEntry(raw);
        if (entry === null) return;
        if (entry.kind === "none") view.say(CLAIM_WORDS.notAToken);
        else {
          rememberClaimArrival(entry);
          onArrival(entry);
        }
      }}
    />
  );
}

export function ClaimRoute() {
  const location = useLocation();
  const navigate = useNavigate();
  const root = useRef<HTMLDivElement | null>(null);
  const [arrival, setArrival] = useState<ClaimArrival>(() => {
    captureClaimArrivalFromPage();
    return peekClaimArrival();
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once, on arrival
  useEffect(() => {
    if (location.search || location.hash) {
      navigate(location.pathname, { replace: true });
    }
  }, []);

  const drop = arrival.kind === "drop" ? arrival : null;
  return (
    <div className="section__inner">
      <div ref={root}>
        <div className="section__head">
          <h1>{drop ? "Open a drop" : "Accept a claim"}</h1>
        </div>
        {drop ? (
          <Suspense fallback={<MissingPart />}>
            <DropClaimScreen
              token={drop.token}
              fragmentKey={drop.key}
              pkt={drop.pkt}
              onSettled={() => takeClaimArrival()}
            />
          </Suspense>
        ) : (
          <ClaimFlow
            key={
              arrival.kind === "claim" || arrival.kind === "drop"
                ? arrival.token
                : arrival.kind
            }
            arrival={arrival}
            onArrival={setArrival}
            root={root}
          />
        )}
      </div>
      {arrival.kind !== "none" ? (
        <Suspense fallback={drop ? null : <MissingPart />}>
          <ClaimDifferentLink
            onChoose={() => {
              forgetClaim();
              claimHookSeams.ceremony().forget();
              setArrival({ kind: "none" });
            }}
          />
        </Suspense>
      ) : null}
      <Link className="unlock__switch" to="/vault">
        Vault
      </Link>
    </div>
  );
}
