import type {
  RouteContribution,
  ShellWrapperContribution,
  UnlockEffectContribution,
} from "@opensesame/app-core/lib/capabilities/runtime-contract.js";
import { hasAuthResponse as defaultHasAuthResponse } from "@opensesame/app-core/lib/federation-response.js";
import { recoverPendingFederatedLink as defaultRecoverPendingFederatedLink } from "@opensesame/app-core/lib/guest-auth.js";
import type { CapabilityId } from "@opensesame/capability-composition";
import {
  type ComponentType,
  type ReactNode,
  Suspense,
  createContext,
  useContext,
  useEffect,
  useSyncExternalStore,
} from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router";
import {
  type VaultStatus,
  useAfterUnlock,
  useOpenVaultKey,
  useRotationQueue,
  useVaultLanding,
} from "./app-root-hooks.js";
import { AppVaultShell } from "./app-vault-shell.js";
import { useComposition, usePlanSettling } from "./bindings/capabilities.js";
import {
  GateActivation,
  useGateActivation,
} from "./bindings/gate-activation.js";
import { ContextMenuLayer } from "./components/context-menu/ContextMenuLayer.js";
import { ExplainCard } from "./components/explain/ExplainCard.js";
import { Notices } from "./components/Notices.js";
import { Framed, UngatedRoute, ungatedRoute } from "./components/RouteFrame.js";
import {
  MissingPart,
  VaultContentSkeleton,
  VaultShellSkeleton,
} from "./components/VaultShellSkeleton.js";
import { appPath } from "./lib/app-path.js";
import { usePaneEscape } from "./lib/pane-escape.js";
import { lazy } from "./lib/stale-asset.js";
import { useSwUpdateHost } from "./lib/sw-update-guard.js";
import { unlockCeremonyStore } from "./lib/unlock-ceremony-store.js";
import {
  useSessionGuards as defaultUseSessionGuards,
  useTheme as defaultUseTheme,
  useVault as defaultUseVault,
} from "./lib/vault/hooks.js";
import { UnlockScreen as DefaultUnlockScreen } from "./screens/UnlockScreen.js";
import { GateHost } from "./tutorial/gate-seat.js";

export { useCapabilityGate } from "./app-root-hooks.js";

import { useRegistryContributions as defaultUseContributions } from "./bindings/contributions.js";
import { useShellReady as defaultUseShellReady } from "./bindings/shell-ready.js";

// Optional sections arrive through approved route contributions. Only the
// core shell and its screens may reference their chunks directly here.
const UnlockedStorage = lazy(() =>
  import("./sections/vault/ExportKey.js").then((m) => ({
    default: m.UnlockedStorage,
  })),
);
const loadAppShell = () => import("./components/AppShell.js");
const loadVaultSection = () => import("./sections/VaultSection.js");
const DefaultAppShell = lazy(() =>
  loadAppShell().then((m) => ({ default: m.AppShell })),
);
const DefaultVaultSection = lazy(() =>
  loadVaultSection().then((m) => ({ default: m.VaultSection })),
);
const DefaultVaultWelcome = lazy(() =>
  loadVaultSection().then((m) => ({ default: m.VaultWelcome })),
);

const DeadmanRelease = lazy(() =>
  import("./screens/DeadmanRelease.js").then((m) => ({
    default: m.DeadmanRelease,
  })),
);
const DefaultFederationReturn = lazy(() =>
  import("./screens/FederationReturn.js").then((m) => ({
    default: m.FederationReturn,
  })),
);
const DefaultHealthPanel = lazy(() =>
  import("./sections/vault/HealthPanel.js").then((m) => ({
    default: m.HealthPanel,
  })),
);
const DefaultItemDetail = lazy(() =>
  import("./sections/vault/ItemDetail.js").then((m) => ({
    default: m.ItemDetail,
  })),
);
const DefaultItemEditor = lazy(() =>
  import("./sections/vault/ItemEditor.js").then((m) => ({
    default: m.ItemEditor,
  })),
);
const DefaultSettingsSection = lazy(() =>
  import("./sections/SettingsSection.js").then((m) => ({
    default: m.SettingsSection,
  })),
);

const DevLockV5Demo = import.meta.env.DEV
  ? lazy(() =>
      import("./dev/LockV5Demo.js").then((m) => ({ default: m.LockV5Demo })),
    )
  : null;

type EditorProps = { mode: "edit" | "new" };

export type AppSlots = {
  hasAuthResponse: (search: string) => boolean;
  useVault: () => VaultStatus;
  useTheme: () => void;
  useSessionGuards: () => void;
  useRouteContributions: () => readonly RouteContribution[];
  useUnlockEffects: () => readonly UnlockEffectContribution[];
  useShellWrappers: () => readonly ShellWrapperContribution[];
  /** Hold the shell until the unlocked vault's generation has activated. */
  useShellReady: (status: string, tomb: string | undefined) => boolean;
  /** Core sign-in: raise a federated link a locked vault deferred (ADR 0033). */
  recoverPendingFederatedLink: () => void;
  AppShell: ComponentType<{ children?: ReactNode }>;
  FederationReturn: ComponentType;
  UnlockScreen: ComponentType;
  SettingsSection: ComponentType;
  VaultSection: ComponentType;
  VaultWelcome: ComponentType;
  HealthPanel: ComponentType;
  ItemDetail: ComponentType;
  ItemEditor: ComponentType<EditorProps>;
};

const defaultSlots: AppSlots = {
  hasAuthResponse: defaultHasAuthResponse,
  useVault: defaultUseVault,
  useTheme: defaultUseTheme,
  useSessionGuards: defaultUseSessionGuards,
  useRouteContributions: () => defaultUseContributions("route"),
  useUnlockEffects: () => defaultUseContributions("unlock-effect"),
  useShellWrappers: () => defaultUseContributions("shell-wrapper"),
  useShellReady: defaultUseShellReady,
  recoverPendingFederatedLink: defaultRecoverPendingFederatedLink,
  AppShell: DefaultAppShell,
  FederationReturn: DefaultFederationReturn,
  UnlockScreen: DefaultUnlockScreen,
  SettingsSection: DefaultSettingsSection,
  VaultSection: DefaultVaultSection,
  VaultWelcome: DefaultVaultWelcome,
  HealthPanel: DefaultHealthPanel,
  ItemDetail: DefaultItemDetail,
  ItemEditor: DefaultItemEditor,
};

const AppSlotsContext = createContext<AppSlots>(defaultSlots);

/**
 * Path prefixes that belong to optional sections, and the capability that
 * registers each. While its owner is unapproved, a deep link there is answered
 * with `UnavailableRoute` rather than a silent redirect, so the person learns
 * the function is absent on this installation (SURFACE/LOAD-03).
 */
const OPTIONAL_SECTIONS: ReadonlyArray<readonly [string, CapabilityId]> = [
  ["/access", "access.authority"],
  ["/agents", "access.authority"],
  ["/sites", "access.authority"],
  ["/identity", "identity.local-iam"],
  ["/connections", "connectors.external"],
  ["/wallet", "wallet.spending"],
  ["/activity", "activity.log"],
  ["/broker", "identity.site-broker"],
  ["/live", "sharing.live"],
];

function sectionOwner(pathname: string): CapabilityId | null {
  const section = OPTIONAL_SECTIONS.find(
    ([prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
  return section?.[1] ?? null;
}

/** Neutral answer for a known optional path this installation does not carry. */
export function UnavailableRoute() {
  return (
    <main id="main" className="section" tabIndex={-1}>
      <p className="hint">This page is off.</p>
      <p>
        <Link to="/settings/features">See what you can turn on</Link>
      </p>
      <p>
        <Link to="/vault">Back to your vault</Link>
      </p>
    </main>
  );
}

/** The page is on, but its files or its start failed: never "off". */
function UnloadedRoute() {
  return (
    <main id="main" className="section" tabIndex={-1}>
      <MissingPart>
        <p className="hint">This page didn’t load.</p>
      </MissingPart>
      <p>
        <Link to="/vault">Back to your vault</Link>
      </p>
    </main>
  );
}

function Fallback() {
  const location = useLocation();
  const snapshot = useComposition();
  const settling = usePlanSettling();
  // Nothing is decided while the plan is still coming up: an approved
  // capability registers its routes when its module activates, and a cold
  // deep link can match before that (`lib/capabilities/settling.ts`).
  if (settling) return null;
  const owner = sectionOwner(location.pathname);
  if (owner && !snapshot.plan?.approvedCapabilities.includes(owner))
    return <UnavailableRoute />;
  if (owner && snapshot.lifecycle[owner] !== "active") return <UnloadedRoute />;
  return <Navigate to="/vault" replace />;
}

function VaultApp() {
  const slots = useContext(AppSlotsContext);
  const { status, tomb, guest, decoy } = slots.useVault();
  const ceremonyActive = useSyncExternalStore(
    unlockCeremonyStore.subscribe,
    unlockCeremonyStore.getSnapshot,
  );
  const location = useLocation();
  const navigate = useNavigate();
  const routes = slots.useRouteContributions();
  const wrappers = slots.useShellWrappers();
  const effects = slots.useUnlockEffects();
  const shellReady = slots.useShellReady(status, tomb);
  slots.useTheme();
  slots.useSessionGuards();
  useAfterUnlock(
    status,
    tomb,
    guest,
    effects,
    slots.recoverPendingFederatedLink,
  );

  useVaultLanding(status, location.pathname, navigate);
  // Enrolling a guest's first key makes it durable in place. Keep its open
  // ceremony while still resetting the tree for another tomb, a fresh guest
  // session on the same tomb, or a decoy actor.
  const openVaultKey = useOpenVaultKey(tomb, guest === true);

  // Overlap downloads with activation, without fetching a vault listing
  // for a locked tab or a deep link to another section.
  const vaultRoute =
    location.pathname === "/" ||
    location.pathname === "/vault" ||
    location.pathname.startsWith("/vault/");
  useEffect(() => {
    if (status !== "unlocked") return;
    if (slots.AppShell === DefaultAppShell)
      void loadAppShell().catch(() => undefined);
    if (vaultRoute && slots.VaultSection === DefaultVaultSection) {
      void loadVaultSection().catch(() => undefined);
    }
  }, [status, vaultRoute, slots.AppShell, slots.VaultSection]);

  const shell = (
    <AppVaultShell
      key={JSON.stringify([openVaultKey, decoy === true])}
      slots={slots}
      wrappers={wrappers}
      routes={routes}
      fallback={Fallback}
    />
  );

  // One stable frame across lock, unlock and the door ceremony. Switching
  // between a bare gate and a gate beside the shell would remount the unlock
  // screen at the moment the vault opens, losing the ceremony token; keeping
  // the two slots in the same fragment lets the gate finish where it started.
  return (
    <>
      {status === "unlocked" ? (
        shellReady ? (
          shell
        ) : (
          <VaultShellSkeleton />
        )
      ) : null}
      {status !== "unlocked" || ceremonyActive ? (
        <GateHost wrappers={wrappers}>
          <slots.UnlockScreen />
        </GateHost>
      ) : null}
    </>
  );
}

/**
 * The federated return runs without unlocking the vault, as does any route a
 * module marked `gate: "any"` (a popup, or a ceremony page that holds no
 * key). Everything else stays behind the master-password gate, and the
 * front door stays in front of every other path (ADR 0090).
 */
export function AppRoot({ slots }: { slots?: Partial<AppSlots> } = {}) {
  usePaneEscape();
  useSwUpdateHost();
  const resolved = slots ? { ...defaultSlots, ...slots } : defaultSlots;
  const location = useLocation();
  const routes = resolved.useRouteContributions();
  const wrappers = resolved.useShellWrappers();
  const vault = resolved.useVault();
  useRotationQueue(vault.status, vault.tomb, vault.items, vault.guest);
  const isAuthCallback = resolved.hasAuthResponse(location.search);
  const isDeadmanRelease = location.pathname === "/deadman";
  const activation = useGateActivation(
    vault.status === "unlocked" ||
      appPath(location.pathname) !== "locked" ||
      isAuthCallback,
  );
  if (
    import.meta.env.DEV &&
    DevLockV5Demo &&
    location.pathname === "/dev/lock-v5"
  ) {
    return (
      <AppSlotsContext.Provider value={resolved}>
        <Suspense fallback={null}>
          <DevLockV5Demo />
        </Suspense>
        <ContextMenuLayer />
      </AppSlotsContext.Provider>
    );
  }

  const ungated = isAuthCallback
    ? null
    : ungatedRoute(routes, location.pathname, vault.status === "unlocked");
  const body = isAuthCallback ? (
    <GateHost wrappers={wrappers}>
      <Suspense fallback={<VaultContentSkeleton />}>
        <resolved.FederationReturn />
      </Suspense>
    </GateHost>
  ) : isDeadmanRelease ? (
    <GateHost wrappers={wrappers}>
      <Framed>
        <Suspense fallback={<VaultContentSkeleton />}>
          <DeadmanRelease />
        </Suspense>
      </Framed>
    </GateHost>
  ) : ungated ? (
    <GateHost wrappers={wrappers}>
      <UngatedRoute route={ungated} />
    </GateHost>
  ) : (
    <VaultApp />
  );

  // The unlocked shell carries its own bell. Every other screen — locked,
  // the federated return, a route on its own page — has none, and a failure
  // is a notice in the tray, so it gets the corner one.
  const shellless =
    isAuthCallback ||
    isDeadmanRelease ||
    ungated !== null ||
    vault.status !== "unlocked";

  return (
    <AppSlotsContext.Provider value={resolved}>
      <GateActivation.Provider value={activation}>
        <Notices shellless={shellless}>{body}</Notices>
      </GateActivation.Provider>
      <StorageNotice vault={vault} />
      <ContextMenuLayer />
      <ExplainCard />
    </AppSlotsContext.Provider>
  );
}

function StorageNotice({ vault }: { vault: VaultStatus }) {
  const { status, tomb, guest, items } = vault;
  if (status !== "unlocked" || !tomb || guest || !items?.length) return null;
  return (
    <Suspense fallback={null}>
      <UnlockedStorage key={tomb} tomb={tomb} items={items} />
    </Suspense>
  );
}
