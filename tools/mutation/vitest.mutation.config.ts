import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Projects below are repository-relative; the config lives in tools/mutation/.
const root = fileURLToPath(new URL("../..", import.meta.url));

/**
 * Every suite runs under its own package's config. One shared config had to
 * copy each package's environment, aliases and setup, and fell behind them.
 */
export default defineConfig({
  root,
  test: {
    projects: [
      "packages/!(README.md)",
      // Its Playwright specs share the default test pattern.
      "!packages/cua-password-reset",
      "apps/*/vitest.config.ts",
      "apps/pages/vite.config.ts",
    ],
  },
});
