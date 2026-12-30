import { installRouterNavigate } from "@opensesame/app-core/lib/router-seam.js";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useLocation, useNavigate } from "react-router";
import { usePlanSettling } from "../bindings/capabilities.js";
import { keyboardIsIdle, landFocus } from "../lib/focus.js";
import {
  createChordState,
  createKeymapHandler,
  focusVaultListing,
  registerKeymapHelp,
} from "../lib/keymap.js";
import { useKeymapEvents } from "../lib/keymap-events.js";
import { useTabSwipe } from "../lib/tab-swipe-hook.js";
import { useGestures } from "../lib/use-gestures.js";
import { useNarrow } from "../lib/use-narrow.js";
import { useVault, useVaultStore } from "../lib/vault/hooks.js";
import {
  gateIsPresent,
  subscribeGatePresence,
} from "../tutorial/gate-presence.js";
import { AppHeader } from "./AppHeader.js";
import { BackupReminder } from "./BackupFile.js";
import { Crumbs } from "./Crumbs.js";
import { DuressPresentationOverlay } from "./duress/DuressPresentationOverlay.js";
import { KeymapSheet } from "./KeymapSheet.js";
import { LegacyIdentityNotice } from "./LegacyIdentityNotice.js";
import { NavTree } from "./NavTree.js";
import { PageTreeExpansionProvider } from "./page-tree-expansion.js";
import {
  type SectionRowModel,
  sectionForPath,
  useSections,
} from "./RailRows.js";
import { Recommender, VaultOpenedSignal } from "./Recommender.js";
import { RecoveryKeyOffer } from "./RecoveryKeyOffer.js";
import { SetupTipSession } from "./SetupTipSession.js";
import { Statusline } from "./Statusline.js";
import { ToastStack } from "./ToastStack.js";

/**
 * A capability removed while its route is current leaves the person on a
 * screen that no longer exists (SURFACE-09). The shell returns to the vault
 * and lands the keyboard there, rather than on a blank pane or on `body`.
 * A cold load of an unregistered path is not this case: no section was ever
 * matched, and the router's own fallback answers it. Nor is a navigation to
 * a route that is not a rail section (`/device`, `/claim`, `/agents`): the
 * path changed, the sections did not, and the router either renders the
 * route or falls back itself. Only the same path losing its section counts —
 * comparing the match alone sent every link from a section to such a route
 * back to the vault. And not while a plan is coming up: every section is
 * revoked and registered again when any capability is turned on or off, and
 * a section that is about to return was not removed.
 */
function useDeniedRouteFallback(sections: readonly SectionRowModel[]) {
  const settling = usePlanSettling();
  const location = useLocation();
  const navigate = useNavigate();
  const last = useRef<{ path: string; matched: boolean } | null>(null);
  const landing = useRef(false);
  useEffect(() => {
    const matched = sectionForPath(location.pathname, sections) !== undefined;
    const before = last.current;
    if (settling && !matched && before?.path === location.pathname) return;
    last.current = { path: location.pathname, matched };
    if (before?.path === location.pathname && before.matched && !matched) {
      landing.current = true;
      navigate("/vault", { replace: true });
    }
  }, [sections, settling, location.pathname, navigate]);
  useEffect(() => {
    if (!landing.current || location.pathname !== "/vault") return;
    landing.current = false;
    focusVaultListing();
    if (keyboardIsIdle()) landFocus(document.getElementById("main"));
  }, [location.pathname]);
}

/**
 * The half-typed chord outlives any one shell: a new `navigate`, or a
 * capability's wrapper arriving above the shell, rebuilds the handler, and a
 * `g` typed across that still lands.
 */
const SHELL_CHORD = createChordState();

// Router changes replace navigate. Refresh just the handlers, leaving
// location-aware controls and the outlet to follow their own subscriptions.
function ShellNavigation({ showKeymap }: { showKeymap: () => void }) {
  const navigate = useNavigate();
  useDeniedRouteFallback(useSections());
  const keymap = useMemo(
    () => createKeymapHandler({ navigate, showHelp: showKeymap }, SHELL_CHORD),
    [navigate, showKeymap],
  );

  useEffect(() => {
    window.addEventListener("keydown", keymap, true);
    return () => window.removeEventListener("keydown", keymap, true);
  }, [keymap]);

  // The touch half of the same keymap: two fingers, and a shake (ADR 0170).
  useGestures({ navigate, showHelp: showKeymap, chord: SHELL_CHORD });
  useTabSwipe();

  // The loader builds a module's context before any component renders, so a
  // capability whose tools navigate reads the router through this seam
  // (router-seam.ts). It is installed while the shell is mounted and taken
  // back when it is not.
  useEffect(() => installRouterNavigate(navigate), [navigate]);

  useEffect(() => registerKeymapHelp(showKeymap), [showKeymap]);

  // A macro bound to `on: unlock` or `on: enter:<section>` (ADR 0156).
  useKeymapEvents(useVaultStore(), navigate);

  return null;
}

function Shell({ children }: { children?: ReactNode }) {
  const narrow = useNarrow();
  const [recommendationSeat, placeRecommendation] =
    useState<HTMLDivElement | null>(null);
  const gatePresent = useSyncExternalStore(
    subscribeGatePresence,
    gateIsPresent,
    gateIsPresent,
  );
  const [keymapOpen, setKeymapOpen] = useState(false);
  const showKeymap = useCallback(() => setKeymapOpen(true), []);
  const closeKeymap = useCallback(() => setKeymapOpen(false), []);
  return (
    <div className="app">
      <ShellNavigation showKeymap={showKeymap} />
      <a href="#main" className="skip-link visually-hidden">
        Skip to content
      </a>
      <AppHeader />
      <aside className="rail">
        {/* One tree at a time: below the breakpoint the rail is not drawn and
            the vault's first pane carries the tree (`VaultSection`), so a
            second `role="tree"` never shares the page with it. */}
        <div className="rail__scroll">{narrow ? null : <NavTree />}</div>
      </aside>

      <div className="main">
        <section
          className="first-visit-seat"
          data-first-visit-offer="shell"
          aria-label="Walkthrough offers"
          aria-live="polite"
        />
        <div className="recommendation-seat" ref={placeRecommendation} />
        <BackupReminder />
        <Crumbs />

        <DuressPresentationOverlay />
        {children}
      </div>

      {/* Transient echoes float over the frame; recommendations use the row
          above so an unanswered offer cannot cover the current task. */}
      <ToastStack inlineSeat={recommendationSeat} active={!gatePresent} />
      {/* What the person just did may be worth one recommendation (ADR 0221). */}
      <Recommender />
      {/* After the recommender, so it is listening when the vault opens. */}
      <VaultOpenedSignal />
      {/* After the toast stack, so its arrival subscription is already up. */}
      <LegacyIdentityNotice />

      <Statusline />

      {keymapOpen ? <KeymapSheet open close={closeKeymap} /> : null}
      {/* Last, so it is the topmost sheet: a vault was just made (ADR 0232). */}
      <RecoveryKeyOffer />
    </div>
  );
}

/**
 * Unlocked chrome. Support is mounted at the app root, not here, and so is
 * every optional section's own state: the connectors module wraps its route
 * and tree in `ConnectionsNavigation` itself, so the shell imports nothing a
 * plan may have excluded.
 */
export function AppShell({ children }: { children?: ReactNode }) {
  const { tomb } = useVault();
  return (
    <PageTreeExpansionProvider key={tomb}>
      <SetupTipSession>
        <Shell>{children}</Shell>
      </SetupTipSession>
    </PageTreeExpansionProvider>
  );
}
