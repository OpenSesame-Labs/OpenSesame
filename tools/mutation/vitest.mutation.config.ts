import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { shellBuildMetadata } from "../../apps/pages/scripts/shell-build-metadata-plugin.mjs";
import controlPlane from "../../packages/control-plane/vitest.config.js";

// Globs below are repository-relative; the config lives in tools/mutation/.
const root = fileURLToPath(new URL("../..", import.meta.url));

export default defineConfig({
  root,
  // Pages' test setup reads the shell's build metadata from this plugin.
  plugins: [shellBuildMetadata()],
  test: {
    environment: "node",
    include: [
      "apps/**/src/**/*.{test,spec}.{ts,tsx}",
      "packages/**/src/**/*.{test,spec}.{ts,tsx}",
      "packages/**/tests/**/*.test.ts",
    ],
    // The Identity suites boot with their own package's settings.
    env: controlPlane.test?.env,
    // Pages' own test setup: installs the app-core host (ADR 0133).
    setupFiles: ["apps/pages/src/host/test-setup.ts"],
    testTimeout: 60_000,
    hookTimeout: 30_000,
  },
});
