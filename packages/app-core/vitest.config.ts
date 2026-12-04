import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const osDomain = (path: string) =>
  fileURLToPath(new URL(`../os-domain/src/${path}`, import.meta.url));

export default defineConfig({
  define: {
    "process.env.NODE_DEBUG_NATIVE": "false",
    __GATE_SETUP_ROAD__: JSON.stringify(""),
  },
  resolve: {
    // The same browser entry points the Pages build resolves, so the core is
    // tested against the modules it ships with. Subpaths precede the bare
    // package alias.
    alias: {
      "@opensesame/os-domain/authority-templates": osDomain(
        "authority-templates/index.ts",
      ),
      "@opensesame/os-domain/wallet": osDomain("wallet/index.ts"),
      "@opensesame/os-domain": osDomain("browser.ts"),
    },
  },
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
    // PIN suites derive real 10M-iteration PBKDF2 wraps; under a loaded
    // full-suite run the KDF alone can exceed the default budget.
    testTimeout: 60_000,
    hookTimeout: 20_000,
    // Real local TLS/HTTP fixtures can miss a short deadline under a loaded
    // 12k-test run. Retry once; deterministic product failures still fail twice.
    retry: 1,
    setupFiles: ["./src/test-setup.ts"],
  },
});
