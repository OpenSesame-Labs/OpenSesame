import { createContext } from "react";
import type { SupportController } from "./session.js";

/**
 * The support controller's context, on its own so a hook outside `session.ts`
 * can read it without importing the composition root at runtime — the type
 * import above is erased, and a module cycle through the shell is what left
 * this undefined at render once.
 */
export const SupportContext = createContext<SupportController | null>(null);

import type { GuideRouteId } from "@opensesame/app-core/tutorial/registry/routes.js";
import { useContext, useEffect } from "react";
export const SupportRouteOverrideContext = createContext<
  (route: GuideRouteId | null) => void
>(() => {});

/**
 * Screens that are not a URL — unlock, setup, the broker popup — declare
 * themselves so page context names the ceremony the person is actually in,
 * not the path the router still holds.
 */
export function useSupportRoute(route: GuideRouteId): void {
  const setOverride = useContext(SupportRouteOverrideContext);
  useEffect(() => {
    setOverride(route);
    return () => setOverride(null);
  }, [route, setOverride]);
}
