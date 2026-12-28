// Seed schema configuration before the host's static dependencies construct schemas.
import "@opensesame/app-core/lib/zod-jitless.js";
// Installs the host the shared core reads (ADR 0133).
import "./host/boot.js";
import { onBrowserReset } from "@opensesame/app-core/lib/browser-reset-channel.js";
import { captureLandingReset } from "@opensesame/app-core/lib/browser-reset-landing.js";
import { compositionStore } from "@opensesame/app-core/lib/capabilities/store.js";
import { registerDuressUiModule } from "@opensesame/app-core/lib/duress/feature/mode.js";
import { staleAssetReload } from "@opensesame/app-core/lib/stale-asset-reload.js";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { bootCore } from "./bootstrap/boot.js";
import { createInitialWorkerReleaseProof } from "./browser/worker-initial-release.js";
import { armInstall, ensurePersistence } from "./lib/install.js";
import { installLaunchQueue } from "./lib/launch-intake.js";
import { StaleBuildError, importAppRoot } from "./lib/load-shell.js";
import { watchLinkedPairing } from "./lib/pairing-link.js";
import { installPwaRefresh, offlineReady } from "./lib/pwa-refresh.js";
import { checkForAppUpdate } from "./lib/pwa-update.js";
import { captureShareTarget } from "./lib/share-target-intake.js";
import {
  installStaleAssetReload,
  recoverStaleAsset,
} from "./lib/stale-asset.js";
import { bootTrayNotices } from "./lib/tray-boot.js";
import { ResetGate } from "./screens/unlock/ResetGate.js";
// The shell and the vault load behind the unlock gate (app-root.tsx), but
// their stylesheets stay in the first bundle, ahead of styles.css: a
// stylesheet that arrives with a lazy chunk lands after the shared rules and
// wins every cascade tie they used to win — the editor's type chip lost its
// 44px floor that way. Order here is the order the bundle always had.
import "./components/command-bar.css";
import "./components/connections-tree.css";
import "./components/statusline.css";
import "./components/wordmark.css";
import "./sections/vault.css";
import "./sections/vault/path-field.css";
import "./styles.css";

bootTrayNotices();
staleAssetReload.beginBuild(import.meta.url);
installStaleAssetReload();

const root = document.getElementById("root");
if (!root) throw new Error("missing #root");

const basename = import.meta.env.BASE_URL.replace(/\/$/, "") || "/";

/// A vault must never render inside someone else's frame, where an overlay can
/// aim a click at a reveal or copy control. `frame-ancestors` is the real
/// defence but browsers ignore it from a <meta> tag, and a static host cannot
/// send the header, so refuse to run instead of unlocking inside the frame.
function framed(): boolean {
  try {
    return window.top !== window.self;
  } catch {
    // Cross-origin parents throw on access, which itself answers the question.
    return true;
  }
}

if (framed()) {
  root.textContent =
    "OpenSesame will not run inside a frame. Open it in its own tab.";
  throw new Error("refusing to render inside a frame");
}

// Chromium fires `beforeinstallprompt` as soon as it decides this page is
// installable, which is routinely before the boot below has finished awaiting
// OPFS. Miss that event and there is no second chance until the next load, so
// the listener goes on before anything asynchronous.
armInstall();

// A file launch from the installed app, and a Web Share Target POST that the
// worker staged, both land in the same pending-import slot. Neither reads or
// writes the vault; the normal Import review still asks.
installLaunchQueue();
void captureShareTarget().catch(() => undefined);

// A drive pairing link carries a slot key in its fragment; it leaves the
// address bar before anything renders, and on every later in-page arrival,
// whatever is enabled (ADR 0144).
watchLinkedPairing();

// Another tab reset this browser (screens/unlock/ResetBrowser.tsx): this tab
// stops writing and stops drawing the app at once (ResetGate), and once the
// reset is over starts again as a first visit rather than write back what it
// holds.
onBrowserReset(() => window.location.replace(import.meta.env.BASE_URL));

// A reset that left something behind says so in this address; read it before
// the router does, and take it off (screens/unlock/ResetLeftNotice.tsx).
captureLandingReset();

// The shared core never imports UI (ADR 0133); the shell says how to load the
// duress settings panel when the duress runtime warms its capabilities.
registerDuressUiModule(
  () => import("./components/duress/DuressSettingsPanel.js"),
);

const initialWorkerReleaseProof = createInitialWorkerReleaseProof(
  import.meta.url,
  new URL(import.meta.env.BASE_URL, location.href).href,
);

/**
 * The worker registration controller (S08) picks the variant the plan
 * requires and registers it. Until it lands, boot proceeds without a worker
 * rather than registering one the plan did not ask for.
 */
async function registerWorker(): Promise<void> {
  try {
    const [controller, { DISTRIBUTION }] = await Promise.all([
      import("@opensesame/app-core/lib/capabilities/worker-controller.js"),
      import("./lib/capabilities/distribution.js"),
    ]);
    controller.registerWorkerForPlan(compositionStore, {
      distribution: DISTRIBUTION,
      offlineReady,
      initialReleaseProof: initialWorkerReleaseProof ?? undefined,
    });
  } catch {
    // No controller in this build: no worker is registered.
  }
}

void (async () => {
  await bootCore();
  if (import.meta.env.DEV) await import("./lib/agent-page-dump.js");

  // The shell arrives only after the plan is resolved: optional code is
  // imported by the loader under a lease, never by the entry.
  let AppRoot: typeof import("./app-root.js")["AppRoot"];
  try {
    ({ AppRoot } = await importAppRoot());
  } catch (caught) {
    if (caught instanceof StaleBuildError) {
      const reloading = await recoverStaleAsset();
      if (!reloading) root.textContent = caught.message;
      return;
    }
    throw caught;
  }
  createRoot(root).render(
    <StrictMode>
      <ResetGate>
        <BrowserRouter basename={basename === "/" ? undefined : basename}>
          <AppRoot />
        </BrowserRouter>
      </ResetGate>
    </StrictMode>,
  );
  // The worker controller owns what a change of controller means: a new
  // release reloads the page, the page's own move between worker variants
  // (approving or removing Push notifications) does not. A second listener
  // here would reload on both.
  // An IWA is already a signed, locally bundled app. A service worker would
  // add a second, network-shaped update path and is not registered there.
  // Vite serves HTML at the release worker paths during HMR. Register only
  // from a built app, where the selected worker and its release exist.
  if (!import.meta.env.DEV && location.protocol !== "isolated-app:") {
    void registerWorker();
    installPwaRefresh(checkForAppUpdate);
  }
  // A launch of the already-installed app fires no `appinstalled` and may never
  // mount the install card at all — the reader has no cause to open Settings —
  // so this is the only thing covering them.
  //
  // After the first *paint*, never before: browsers that prompt for persistent
  // storage would otherwise raise a bare permission dialog over a blank page.
  // `render()` only schedules work, so waiting on it is not enough — a frame
  // followed by a task is the point at which something is actually on screen.
  requestAnimationFrame(() => {
    setTimeout(() => void ensurePersistence(), 0);
  });
})().catch(() => {
  // Do not leave the startup state on screen if local initialization fails.
  const status = root.querySelector(".boot__status");
  if (status) {
    status.textContent = "OpenSesame could not start.";
    status.setAttribute("role", "alert");
  } else {
    root.textContent = "OpenSesame could not start.";
  }
});
