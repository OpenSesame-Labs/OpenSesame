import { ambientBootRequested } from "@opensesame/app-core/lib/ambient-auth-seam.js";
import {
  activatePlan,
  activatedGeneration,
  subscribeActivated,
} from "@opensesame/app-core/lib/capabilities/change.js";
import { compositionStore } from "@opensesame/app-core/lib/capabilities/store.js";
import { runtimeConfigSnapshot } from "@opensesame/app-core/lib/runtime-config.js";
import {
  type ComponentProps,
  Suspense,
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { MissingPart } from "../components/VaultShellSkeleton.js";
import { allowOfflineDownloads } from "../lib/pwa-refresh.js";
import { lazy } from "../lib/stale-asset.js";

const agentsAllowed = () =>
  compositionStore
    .getSnapshot()
    .plan?.approvedCapabilities.includes("agents.webmcp") ?? false;

/** A plain lock screen needs the resolved plan, but no routes or jobs yet.
 * Once started, keep the coordinator alive across locks so it can revoke
 * every previous generation. Deep links can need contributions immediately,
 * and so can a browser agent the person let in: its status and navigation
 * tools work on the lock screen too. */
export function useGateActivation(required: boolean, start = activatePlan) {
  const [requested, request] = useState(false);
  const [support, openSupport] = useState(false);
  const agents = useSyncExternalStore(
    compositionStore.subscribe,
    agentsAllowed,
  );
  const active = required || requested || support || agents;
  const [early] = useState(() => {
    if (required || !ambientBootRequested(runtimeConfigSnapshot().ambientAuth))
      return null;
    let release = () => {};
    const resume = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { first: "identity.ambient-sso" as const, resume, release };
  });
  const enabled = active || !!early;
  useEffect(() => {
    if (enabled) return start(compositionStore, early ?? undefined);
  }, [enabled, early, start]);
  useEffect(() => {
    if (!active) return;
    request(true);
    early?.release();
    if (!navigator.serviceWorker?.controller) {
      allowOfflineDownloads();
      return;
    }
    // Installed pages already have a release cache. Avoid rechecking its
    // hundreds of entries while the shell is reading the very same files.
    return afterActivation(
      () => activatedGeneration() === compositionStore.getSnapshot().generation,
      subscribeActivated,
      allowOfflineDownloads,
    );
  }, [active, early]);
  return useMemo(() => ({ request, support, openSupport }), [support]);
}

export const GateActivation = createContext<ReturnType<
  typeof useGateActivation
> | null>(null);

/** Setup, provider sign-in and invitations can need approved modules before unlock. */
export function useGateModules(needed = true): void {
  const request = useContext(GateActivation)?.request;
  useEffect(() => {
    if (needed) request?.(true);
  }, [request, needed]);
}

export type { SetupStep } from "../screens/SetupScreen.js";

const Setup = lazy(() =>
  import("../screens/SetupScreen.js").then((m) => ({ default: m.SetupScreen })),
);

export function SetupScreen(props: ComponentProps<typeof Setup>) {
  useGateModules();
  return (
    <Suspense
      fallback={
        <MissingPart>
          <output>Loading setup…</output>
        </MissingPart>
      }
    >
      <Setup {...props} />
    </Suspense>
  );
}

const Panel = lazy(() =>
  import("../screens/unlock/SignInPanel.js").then((m) => ({
    default: m.SignInPanel,
  })),
);

export function SignInPanel(props: ComponentProps<typeof Panel>) {
  useGateModules();
  return (
    <Suspense
      fallback={
        <MissingPart>
          <output>Loading sign-in…</output>
        </MissingPart>
      }
    >
      <Panel {...props} />
    </Suspense>
  );
}

/** Bound the wait even if an approved module stalls or the tab is hidden. */
export function afterActivation(
  ready: () => boolean,
  subscribe: (listener: () => void) => () => void,
  run: () => void,
) {
  let frame = 0;
  const timeout = setTimeout(finish, 10_000);
  const unsubscribe = subscribe(check);
  function cancel() {
    clearTimeout(timeout);
    if (frame) cancelAnimationFrame(frame);
    unsubscribe();
  }
  function finish() {
    cancel();
    run();
  }
  function check() {
    if (ready() && !frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (ready()) finish();
      });
  }
  check();
  return cancel;
}
