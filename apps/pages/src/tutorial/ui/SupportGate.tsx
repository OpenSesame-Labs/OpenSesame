/**
 * The support capability's part of a gate (ADR 0166): a controller of its own,
 * built with no agent, and the help key in the seat the screen drew.
 *
 * It is drawn beside the screen, not around it (`GateHost`), and it holds no
 * more than the shell's does: the same sheet, the same Tutorials library read
 * through the same gate, the same tour card. What is different is what it is
 * given. The engine is built `offline`, so no agent loader is asked for
 * anything — no on-device model to download, no configured endpoint to send a
 * question to — and the guide runtime is handed a navigator that goes nowhere:
 * a gate has no section to move to, and a tour here may only point and wait.
 * Nothing is written to storage; the transcript is memory, as everywhere.
 */

import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import type { GuideRuntimeSnapshot } from "@opensesame/guide-runtime";
import { type ReactElement, useContext, useEffect, useState } from "react";
import { GateActivation } from "../../bindings/gate-activation.js";
import { type SupportHost, loadBrowserEngine } from "../engine.js";
import {
  carryFirstVaultWait,
  continueFirstVaultGuide,
  takeFirstVaultWait,
} from "../first-vault-handoff.js";
import { useGateRoute, useGateSeat } from "../gate-seat.js";
import { createSupportController, supportSessionSeams } from "../session.js";
import { SupportContext } from "../support-context.js";
import { SupportLauncher } from "./SupportLauncher.js";

/** Swapped by tests; the browser wiring is the default. */
export const supportGateSeams = {
  loadEngine: (host: SupportHost) => loadBrowserEngine(host, { offline: true }),
};

/** The route a gate reports until its screen has said which one it is. */
const GATE_ROUTE = "/unlock";
const FIRST_VAULT_CREATE_TARGETS = new Set(["unlock.create"]);

/** Keep the handoff armed only inside the live create-page walk. */
export function firstVaultSealingState(
  armed: boolean,
  guide: GuideRuntimeSnapshot | null,
  unlocked: boolean,
): boolean {
  // No guide yet: a gate drawn again mid-seal goes on waiting for the last.
  if (guide === null) return armed;
  if (guide.goal !== "gate.front-door") return false;
  if (unlocked) return armed;
  if (guide.status === "done") return false;
  const target = guide.tour?.target;
  if (target != null) return FIRST_VAULT_CREATE_TARGETS.has(target);
  return armed && guide.status === "waiting";
}

export function SupportGate(): ReactElement {
  const route = useGateRoute();
  const seat = useGateSeat();
  const activation = useContext(GateActivation);
  const [controller] = useState(() =>
    createSupportController({
      ...supportSessionSeams,
      loadEngine: (host) => supportGateSeams.loadEngine(host),
      // The shell's controller wipes every mounted target when the vault locks.
      // A gate's controller is torn down by the unlock itself, in the same
      // commit that mounts the shell, so a wipe here would take the shell's
      // targets with it; the screens' own refs already unmount theirs.
      clearTargets: () => {},
    }),
  );

  // Before the teardown below, so this one's cleanup runs first and still
  // knows that the walk was waiting when the controller is destroyed.
  useEffect(() => {
    let sealing = takeFirstVaultWait();
    const check = () => {
      const guide = controller.view().guide;
      const unlocked = vaultStore.getSnapshot().status === "unlocked";
      sealing = firstVaultSealingState(sealing, guide, unlocked);
      if (unlocked && sealing) {
        sealing = false;
        continueFirstVaultGuide();
        // The walk goes on in the shell. Left running, the gate's guide
        // would reach its end and say "Tutorial complete" halfway through.
        controller.stopGuide("superseded");
      }
    };
    const stopGuide = controller.subscribe(check);
    const stopVault = vaultStore.subscribe(check);
    check();
    return () => {
      stopGuide();
      stopVault();
      if (sealing) carryFirstVaultWait();
    };
  }, [controller]);

  useEffect(() => () => controller.destroy(), [controller]);

  // Subscribed here rather than at construction, like the shell's provider, so
  // React discarding a controller in StrictMode leaves no handler behind.
  useEffect(
    () => supportSessionSeams.onLock(() => controller.lock()),
    [controller],
  );

  useEffect(() => {
    controller.setRoute(route ?? GATE_ROUTE);
  }, [controller, route]);

  useEffect(() => {
    controller.setNavigator(() => false);
  }, [controller]);

  useEffect(() => {
    if (activation?.support && seat) {
      activation.openSupport(false);
      seat.querySelector("button")?.focus({ preventScroll: true });
      controller.open();
    }
  }, [activation, controller, seat]);

  return (
    <SupportContext.Provider value={controller}>
      <SupportLauncher gate />
    </SupportContext.Provider>
  );
}
