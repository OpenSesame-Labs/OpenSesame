/**
 * Opening a vault is an act (ADR 0221 §5): it is the first thing a person
 * does with one, and the moment to say that nothing keeps a copy of it
 * anywhere but this browser. So the shell says it happened, once per vault it
 * opens, and the recommender decides whether that earns a recommendation —
 * only while no backup is saved, and only the first time on this device.
 *
 * A guest session is not a vault a person keeps, so it says nothing; a guest
 * vault that gains its first key becomes one, and says it then. It draws
 * nothing, and is mounted after the recommender so the signal is heard.
 */

import { signalRecommendation } from "@opensesame/app-core/lib/recommendations.js";
import { useEffect } from "react";
import { useVault } from "../lib/vault/hooks.js";

export function VaultOpenedSignal(): null {
  const { status, guest } = useVault();
  const kept = status === "unlocked" && guest !== true;
  useEffect(() => {
    if (kept) signalRecommendation("vault.opened");
  }, [kept]);
  return null;
}
