/**
 * The seat a gate screen keeps for the help key (ADR 0166).
 *
 * The screens in front of the shell — the front door, unlock, setup, join, the
 * broker popup and the federation return — have no statusline for the Support
 * mark to sit in. Each draws one `GateHelpSeat` in its own chrome row, beside
 * the keys it already has, and `GateHost` holds the seat and the route the
 * screen declares (`useSupportRoute`) for whoever draws the key.
 *
 * This file is **core**: it imports React and the route context and nothing of
 * the support capability, so a build that excludes `support.guided-help` draws
 * an empty seat that is zero pixels wide. The capability's own part of the gate
 * (`tutorial/ui/SupportGate.tsx`) is drawn *beside* the screen,
 * never around it, so it arriving or leaving cannot remount the screen — a
 * screen that remounted would lose what a person had typed into it.
 */

import type { ShellWrapperContribution } from "@opensesame/app-core/lib/capabilities/runtime-contract.js";
import type { GuideRouteId } from "@opensesame/app-core/tutorial/registry/routes.js";
import {
  type ReactElement,
  type ReactNode,
  createContext,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import { useComposition } from "../bindings/capabilities.js";
import { GateActivation } from "../bindings/gate-activation.js";
import { IconHelp } from "../components/Icons.js";
import { useTabSwipe } from "../lib/tab-swipe-hook.js";
import { enterGate } from "./gate-presence.js";
import { SupportRouteOverrideContext } from "./support-context.js";
import "./first-visit/first-visit-seat.css";
import "./gate-seat.css";

// The approved wrapper takes over the seat once its controller is ready.
// Keep the form mounted while the request is in flight.
function RequestSupport() {
  const activation = useContext(GateActivation);
  const { plan } = useComposition();
  const id = useId();
  if (
    !activation ||
    !plan?.approvedCapabilities.includes("support.guided-help")
  )
    return null;
  return (
    <>
      <button
        id={id}
        type="button"
        className="support-launch support-launch--chrome icon-btn"
        aria-label="Support"
        title="Support"
        aria-haspopup="dialog"
        aria-expanded={false}
        aria-busy={activation.support}
        onClick={() => activation.openSupport(true)}
      >
        <IconHelp size={18} />
      </button>
      <label className="gate-support-label" htmlFor={id} aria-hidden="true">
        {activation.support ? "Loading support…" : "Support"}
      </label>
    </>
  );
}

type Seat = {
  readonly pending?: boolean;
  readonly node: HTMLElement | null;
  readonly place: (node: HTMLElement | null) => void;
};

const SeatContext = createContext<Seat>({ node: null, place: () => {} });
const RouteContext = createContext<GuideRouteId | null>(null);

/** An empty seat in a screen's chrome row. The help key is portalled into it. */
export function GateHelpSeat(): ReactElement {
  const { place, pending } = useContext(SeatContext);
  return (
    <span ref={place} className="gate-seat">
      {pending && <RequestSupport />}
    </span>
  );
}

/** The seat the screen on show has drawn, or null while it has drawn none. */
export function useGateSeat(): HTMLElement | null {
  return useContext(SeatContext).node;
}

/** The route the screen on show declared with `useSupportRoute`, if any. */
export function useGateRoute(): GuideRouteId | null {
  return useContext(RouteContext);
}

/**
 * Around every screen that is not the unlocked shell. It always wraps the
 * screen in the same two providers, whatever the capabilities, and puts what a
 * capability contributed as its `Gate` beside it.
 */
export function GateHost({
  wrappers,
  children,
}: {
  wrappers: readonly ShellWrapperContribution[];
  children: ReactNode;
}): ReactElement {
  // Every gate screen (the door, setup, unlock, the federation return) turns
  // its tabs on a sideways swipe; the shell does the same from `AppShell`.
  useTabSwipe();
  useLayoutEffect(enterGate, []);
  const [node, place] = useState<HTMLElement | null>(null);
  const [route, setRoute] = useState<GuideRouteId | null>(null);
  const pending = !wrappers.some(
    (entry) => entry.id === "support" && entry.Gate,
  );
  const seat = useMemo(() => ({ node, place, pending }), [node, pending]);
  const gates = [...wrappers]
    .filter((entry) => entry.Gate !== undefined)
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  return (
    <SupportRouteOverrideContext.Provider value={setRoute}>
      <SeatContext.Provider value={seat}>
        <div className="gate-offer-frame">
          <div className="gate-offer-frame__body">{children}</div>
          <section
            className="first-visit-seat"
            data-first-visit-offer="gate"
            aria-label="Walkthrough offers"
            aria-live="polite"
          />
        </div>
        <RouteContext.Provider value={route}>
          {gates.map((entry) =>
            entry.Gate ? <entry.Gate key={entry.id} /> : null,
          )}
        </RouteContext.Provider>
      </SeatContext.Provider>
    </SupportRouteOverrideContext.Provider>
  );
}
