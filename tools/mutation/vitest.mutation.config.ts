import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import pages from "../../apps/pages/vite.config";
import appCore from "../../packages/app-core/vitest.config";
import controlPlane from "../../packages/control-plane/vitest.config";

// Projects below are repository-relative; the config lives in tools/mutation/.
const root = fileURLToPath(new URL("../..", import.meta.url));

/**
 * Every suite runs under its own package's config. One shared config had to
 * copy each package's environment, aliases and setup, and fell behind them.
 *
 * Small packages run whole. The three large ones name their suites here, since
 * nearly every suite in them reaches a mutated file through a barrel. Do not
 * move the list to Stryker's `testFiles`: with it set, Stryker 10 activates a
 * module-level mutant after the module has loaded, so no test can detect it.
 */
export default defineConfig({
  root,
  test: {
    projects: [
      "packages/{audit,capability-composition,observability,os-domain,policy,sdk-cli,siop-v2,webmcp}",
      {
        ...controlPlane,
        root: `${root}packages/control-plane`,
        test: {
          ...controlPlane.test,
          name: "control-plane",
          include: [
            "src/__tests__/agent-auth*.test.ts",
            "src/__tests__/identity-link*.test.ts",
          ],
        },
      },
      {
        ...appCore,
        root: `${root}packages/app-core`,
        test: {
          ...appCore.test,
          name: "app-core",
          retry: 0,
          include: [
            "src/lib/{certs,guest-auth,guest-login,notice,probe-failure}*.test.ts",
            "src/lib/duress/redteam/unlock-*.test.ts",
            "src/screens/unlock/unlock-*.test.ts",
          ],
        },
      },
      {
        ...pages,
        root: `${root}apps/pages`,
        test: {
          ...pages.test,
          name: "pages",
          retry: 0,
          include: [
            "src/lib/{keymap,pane-escape,tree-motion}*.test.{ts,tsx}",
            "src/lib/duress/redteam/gaps.honest.test.ts",
            "src/sections/settings/keybindings/*.test.tsx",
          ],
        },
      },
    ],
  },
});
