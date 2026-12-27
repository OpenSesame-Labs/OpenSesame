import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isFunction } from "@opensesame/os-domain";
import { defineConfig, devices } from "@playwright/test";
import { resolveChromium } from "./src/browser.js";

// Pages development owns 5180. Visual tests preview the Pages build on a
// dedicated strict port so Playwright never reuses an unrelated long-running
// developer server. 5181 was the retired ceremonies app's (ADR 0140): every
// ceremony is a Pages route now, so there is one app to preview, here.
const PORT = 5182;
const HOST = "127.0.0.1";
const BASE_URL = `http://${HOST}:${PORT}`;

/**
 * apps/pages is built for GitHub Pages by default (`base: "/OpenSesame/"` in
 * apps/pages/vite.config.ts), which means `vite preview` serves the app only
 * under that path prefix and a request to "/" 404s. Playwright's baseURL
 * joining treats a leading "/" in page.goto() as an absolute path against the
 * origin (it does NOT respect a non-root baseURL path segment), so the whole
 * suite is far simpler if the app is served at "/" instead. VITE_BASE
 * overrides that default for both the build and the preview server started
 * below — this env var is apps/pages' own escape hatch, not something new we
 * invented here.
 */
const PREVIEW_ENV = { VITE_BASE: "/" };

/**
 * Prefer a pinned Chromium at /opt/pw-browsers (container image). Otherwise
 * use the newest full Chromium already in the Playwright cache so this suite
 * does not depend on a matching `chromium_headless_shell-<rev>` download.
 */
const PINNED_CHROMIUM = "/opt/pw-browsers/chromium";

const chromiumPath = resolveChromium(
  process.env.PLAYWRIGHT_CHROMIUM,
  PINNED_CHROMIUM,
  process.env.PLAYWRIGHT_BROWSERS_PATH ??
    join(homedir(), ".cache", "ms-playwright"),
);
const VISUAL_OUT_DIR = "../../work/visual-contract-dist";
const previewCommand = `npm exec -w @opensesame/pages -- vite preview --outDir ${VISUAL_OUT_DIR} --host ${HOST} --port ${PORT} --strictPort`;
const usePrebuilt = process.env.PAGES_VISUAL_PREBUILT === "1";
if (usePrebuilt) {
  const index = new URL(
    "../../work/visual-contract-dist/index.html",
    import.meta.url,
  );
  if (
    !existsSync(index) ||
    !readFileSync(index, "utf8").includes('src="/assets/')
  ) {
    throw new Error(
      "PAGES_VISUAL_PREBUILT requires an isolated Pages build with VITE_BASE=/",
    );
  }
}

/**
 * Chromium's own process sandbox refuses to start when the launching process
 * is root ("Running as root without --no-sandbox is not supported",
 * https://crbug.com/638180) — common for containerized CI/agent runners.
 * `--no-sandbox` is scoped to exactly that case (checked via getuid, not an
 * env var guess) so a normal, non-root developer machine keeps Chromium's
 * full process sandbox by default.
 */
const isRoot = isFunction(process.getuid) && process.getuid() === 0;

/** One set of fonts on every Linux host, so a capture shows the app and not the machine. */
const FONTCONFIG_FILE = fileURLToPath(new URL("./fonts.conf", import.meta.url));

const launchOptions = {
  env: { ...process.env, FONTCONFIG_FILE },
  ...(chromiumPath ? { executablePath: chromiumPath } : undefined),
  ...(isRoot ? { args: ["--no-sandbox"] } : undefined),
};

export default defineConfig({
  testDir: "./tests",
  outputDir: "./output/test-results",
  timeout: 60_000,
  // Multiple concurrent Chromium workers can exhaust memory/fds in a
  // constrained container, surfacing as spurious "browser has been closed"
  // failures unrelated to the app under test. This suite is a manually-run
  // visual check, not a tight CI loop, so serial execution is the safer
  // default; a real developer machine will still finish this in ~1 minute.
  workers: 1,
  expect: {
    timeout: 10_000,
  },
  fullyParallel: false,
  forbidOnly: false,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: BASE_URL,
    launchOptions,
    trace: "retain-on-failure",
    screenshot: "off",
    // A fresh context installs Pages' service worker, and its first
    // `controllerchange` reloads the page (apps/pages/src/main.tsx) — at a
    // moment of its own choosing, so a capture could land on the blank frame
    // between the two documents. The contract is the rendered app, not the
    // worker; the other Pages harnesses block it the same way.
    serviceWorkers: "block",
  },
  webServer: {
    // turbo builds the workspace packages Pages imports first; a bare
    // `npm run build` -w @opensesame/pages fails on a fresh checkout whose
    // dependencies have never been built.
    command: usePrebuilt
      ? previewCommand
      : `npm exec -- turbo run build --filter=@opensesame/pages^... && npm exec -w @opensesame/pages -- node scripts/stamped-build.mjs 'vite build --outDir ${VISUAL_OUT_DIR} --emptyOutDir && PAGES_OUT_DIR=${VISUAL_OUT_DIR} node scripts/build-workers.mjs' && npm exec -w @opensesame/pages -- vite preview --outDir ${VISUAL_OUT_DIR} --host ${HOST} --port ${PORT} --strictPort`,
    // Playwright 1.55.1 rejects a webServer config specifying both `port`
    // and `url` ("Either 'port' or 'url' should be specified"); `url` alone
    // both pins the readiness check and matches `use.baseURL` above, so it's
    // the only one needed.
    url: BASE_URL,
    env: PREVIEW_ENV,
    reuseExistingServer: false,
    timeout: 180_000,
  },
  projects: [
    {
      name: "desktop",
      use: {
        ...devices["Desktop Chrome"],
        // Matches the actual tests/visual-contract/baselines/*-desktop.png baseline
        // dimensions (verified via their PNG IHDR chunks), not an assumed
        // 1280x800 — a mismatch here fails every desktop shot on size alone,
        // independent of any real visual regression.
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: "mobile",
      use: {
        ...devices["iPhone 13"],
        // devices["iPhone 13"] sets defaultBrowserType: "webkit" to emulate
        // real Mobile Safari — but only Chromium is preinstalled in this
        // repo's environments (PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1, see
        // launchOptions above). Keep the device's UA/viewport/touch
        // properties for realistic mobile emulation, but force Chromium as
        // the actual engine so this works everywhere Chromium does.
        defaultBrowserType: "chromium",
        viewport: { width: 390, height: 844 },
        // The checked-in *-mobile.png baselines are exactly 390x844 (verified
        // via their PNG IHDR chunks, same as the desktop 1440x900 fix above).
        // devices["iPhone 13"]'s deviceScaleFactor: 3 would triple that to
        // 1170x2532, failing every mobile shot on a dimension mismatch alone.
        deviceScaleFactor: 1,
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
});
