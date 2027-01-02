import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import {
  areasForPaths,
  bundlePackageDirs,
  pushPackageDirs,
  repoRootFromHere,
} from "./ci-changed-areas.mjs";
import { readWorkflow } from "./ci-checkout.test-support.mjs";

const root = repoRootFromHere();
const {
  yaml: complete,
  workflow: { jobs },
} = readWorkflow("ci-prerelease-checks");
const aggregate = jobs["bundle-check"];
const report = aggregate.steps.find(
  (step) => step.name === "Report the required check",
)?.run;
const pages = ["apps/pages", "packages/app-core", "packages/vault-core"];
const pushDirs = [
  "packages/control-plane",
  "packages/database",
  "packages/identity-worker",
  "packages/notification-adapters",
  "packages/os-domain",
];

function check(paths, enabled, dirs = pages) {
  expect(areasForPaths(paths, dirs, pushDirs), paths.join(", ")).toEqual({
    typescript: enabled.includes("typescript"),
    bundle: enabled.includes("bundle"),
    rust: enabled.includes("rust"),
    mtls: enabled.includes("mtls"),
    push: enabled.includes("push"),
  });
}

const pagesChecks = ["typescript", "bundle"];
const rustTransport = ["rust", "mtls"];

describe("ci changed areas", () => {
  it("runs Pages checks for a journey script and skips Rust and mTLS", () => {
    check(["apps/pages/scripts/lib/j-travel-journey.mjs"], pagesChecks);
  });

  it("runs Rust alone for a crate outside the mTLS set", () => {
    check(["crates/sealed-store/src/lib.rs"], ["rust"]);
  });

  it("runs Rust and mTLS for the gateway and the transport crates", () => {
    for (const path of [
      "crates/gateway/src/routes/taskbus_config_tests.rs",
      "crates/gateway/src/lib.rs",
      "crates/transport-security/src/lib.rs",
      "crates/task-bus/src/lib.rs",
    ]) {
      check([path], rustTransport);
    }
  });

  it("runs mTLS for the packages and Pages files that suite executes", () => {
    check(
      ["packages/os-domain/src/index.ts"],
      [...pagesChecks, "mtls", "push"],
      ["packages/os-domain"],
    );
    check(["packages/oauth-provider/src/index.ts"], ["typescript", "mtls"], []);
    check(["packages/control-plane/src/app.ts"], ["typescript", "push"], []);
    check(
      ["packages/control-plane/src/transport/mod.ts"],
      ["typescript", "push", "mtls"],
      [],
    );
    for (const path of [
      "apps/pages/scripts/lib/transport-journey.mjs",
      "apps/pages/scripts/verify-transport.mjs",
      "packages/app-core/src/lib/transport-status.ts",
    ]) {
      check([path], [...pagesChecks, "mtls"]);
    }
  });
});

describe("docs and workflow files", () => {
  it("runs nothing heavy for docs, and ignores docs beside a real change", () => {
    check(["docs/adr/0090-static.md", "AGENTS.md", "README.md"], []);
    check(["crates/foo/README.md", "crates/foo/src/lib.rs"], ["rust"]);
    check([], []);
  });

  it("runs the TypeScript contract when the workflow changes, not Rust", () => {
    check([".github/workflows/ci.yml"], ["typescript", "push"]);
    check(["scripts/lib/ci-changed-areas.mjs"], ["typescript"], []);
  });
});

describe("Pages graph and required check names", () => {
  it("rebuilds Pages for a Pages dependency and not for Identity", () => {
    check(["packages/app-core/src/lib/vaults.ts"], pagesChecks);
    check(["packages/vault-core/src/index.ts"], pagesChecks);
    check(["packages/control-plane/src/app.ts"], ["typescript", "push"]);
    check(["tools/quality/bundle-budgets.json"], [...pagesChecks, "push"]);
    check(
      ["marketplace/item-types/builtin/login.json"],
      [...pagesChecks, "rust"],
    );
  });

  it("treats the lockfiles as the package managers they belong to", () => {
    check(["Cargo.lock"], rustTransport);
    for (const path of ["package-lock.json", "pnpm-workspace.yaml"]) {
      check([path], [...pagesChecks, "mtls", "push"]);
    }
    check(["crates/sealed-store/Cargo.toml"], ["rust"]);
    check(["crates/gateway/Cargo.toml"], rustTransport);
  });

  it("fails open on a path it does not recognize", () => {
    check(
      ["ops/compose/docker-compose.yml"],
      [...pagesChecks, ...rustTransport, "push"],
    );
  });

  it("walks the real Pages production graph", () => {
    const dirs = bundlePackageDirs(root);
    for (const dir of [...pages, "packages/os-domain"])
      expect(dirs).toContain(dir);
    expect(dirs).not.toContain("packages/control-plane");
    expect(dirs).not.toContain("packages/oauth-provider");
  });

  it("retains protected build reporters while the area classifier only gates CD", () => {
    const { yaml: ci } = readWorkflow("ci");
    for (const name of ["TypeScript", "Bundle budgets", "Rust"]) {
      expect(ci).toContain(`name: ${name}\n`);
    }
    expect(ci).toContain("needs.changes.outputs.typescript == 'true'");
    expect(ci).toContain("needs.changes.outputs.rust == 'true'");
    expect(ci).not.toContain("ci-changed-areas.mjs");
    expect(complete).toContain("ci-changed-areas.mjs");
    expect(complete).toContain("needs.changes.outputs.mtls == 'true'");
    expect(complete).toContain("name: Prerelease gate");
    expect(ci.match(/ {4}if: always\(\)/g)).toHaveLength(3);
    expect(ci).toContain("ci-required-result.mjs");
  });
});

describe("the Web Push walk's area", () => {
  const areas = (path) => areasForPaths([path], pages, pushDirs);

  it("runs the Web Push walk for the server code it exercises, which Pages does not ship", () => {
    // verify:push imports these directly, outside the Pages dependency graph.
    for (const path of [
      "packages/control-plane/src/routes/push-subscriptions.ts",
      "packages/control-plane/src/app.ts",
      "packages/notification-adapters/src/webpush.ts",
      "packages/notification-adapters/test-support/push-standin.ts",
      "packages/identity-worker/src/web-push-channel.ts",
      "packages/identity-worker/src/cleanup.ts",
      "packages/database/src/repos/push-subscriptions-memory.ts",
      "packages/os-domain/src/notifications.ts",
    ]) {
      expect(areas(path), path).toMatchObject({
        push: true,
        bundle: false,
      });
    }
  });

  it("runs the Web Push walk for the walk's own files and the harness that reuses its stack", () => {
    for (const path of [
      "apps/pages/scripts/verify-push.mjs",
      "apps/pages/scripts/lib/push-stack.mjs",
      "apps/pages/scripts/lib/push-browser-shim.mjs",
      "apps/pages/scripts/lib/push-verify-kit.mjs",
      "apps/pages/scripts/lib/capture-harness.mjs",
      "apps/pages/scripts/lib/capture-push-steps.mjs",
      "apps/pages/vite.sw-push.config.ts",
      ".github/workflows/ci.yml",
      "package-lock.json",
    ]) {
      expect(areas(path).push, path).toBe(true);
    }
  });

  it("does not run the Web Push walk for what it cannot reach", () => {
    for (const path of [
      "crates/sealed-store/src/lib.rs",
      "packages/vault-core/src/index.ts",
      "docs/operators/capability-composition.md",
      "apps/pages/scripts/lib/j-travel-journey.mjs",
    ]) {
      expect(areas(path).push, path).toBe(false);
    }
  });

  it("walks the real graph the Web Push walk imports as source", () => {
    const dirs = pushPackageDirs(root);
    for (const dir of pushDirs) expect(dirs).toContain(dir);
    expect(dirs).not.toContain("apps/pages");
  });
});

describe("the Bundle budgets aggregate", () => {
  it("gates the Web Push job on bundle or push, and Bundle budgets still reports it", () => {
    expect(jobs["push-e2e"].if).toBe("needs.changes.outputs.push == 'true'");
    // Derive the gated jobs from the workflow so new jobs cannot silently go unreported.
    const gated = Object.keys(jobs).filter((name) =>
      /^needs\.changes\.outputs\.(bundle|bundle_matrix|push|tutorials|device_inbox|device_identity|live_join) (==|!=) '(true|\[\])'/.test(
        jobs[name].if,
      ),
    );
    expect(gated).toEqual(
      expect.arrayContaining([
        "bundle",
        "push-e2e",
        "tutorials-e2e",
        "device-inbox",
        "device-identity-e2e",
        "live-join-e2e",
        "ai-connections-e2e",
        "tailnet-browser-node-e2e",
      ]),
    );
    for (const name of [...gated, "changes"])
      expect(aggregate.needs).toContain(name);
  });

  it("runs the device identity walk in its own job, gated on the gate the diff reaches, and Bundle budgets still reports it", () => {
    const bundle =
      complete.split("  bundle:")[1]?.split("  push-e2e:")[0] ?? "";
    // Out of the twenty-minute bundle job, which it had filled.
    expect(bundle).not.toContain("verify:device-identity");
    const job =
      complete.split("  device-identity-e2e:")[1]?.split("\n  rust:")[0] ?? "";
    for (const line of [
      "npm run verify:device-identity -w @opensesame/pages",
      "needs: [changes, admit]",
      "if: needs.changes.outputs.device_identity == 'true'",
      "node .ci-control/scripts/lib/ci-pages-build.mjs",
    ])
      expect(job).toContain(line);
    expect(job).toMatch(/timeout-minutes: 15\b/);
    // The aggregate accepts only success or skipped from it.
    expect(report).toContain(
      'identity="${{ needs.device-identity-e2e.result }}"',
    );
    expect(report).toMatch(
      /case "\$identity" in\n\s+success\|skipped\) exit 0 ;;\n\s+\*\) echo[^\n]*; exit 1 ;;/,
    );
  });
});

it.each([
  ["ai-connections-e2e", "ai-connections", "ai-connections-browser", "ai"],
  [
    "tailnet-browser-node-e2e",
    "tailnet-browser",
    "tailnet-browser-node",
    "tailnet",
  ],
])("requires the separate %s browser result", (id, build, out, result) => {
  const verify = id.replace(/-e2e$/, "");
  const job =
    complete.split(`\n  ${id}:\n`)[1]?.split(/\n {2}[a-z0-9-]+:\n/)[0] ?? "";
  for (const line of [
    "if: needs.changes.outputs.bundle == 'true'",
    `npm run build:${build}-verify -w @opensesame/pages`,
    `npm run verify:${verify} -w @opensesame/pages`,
    "PLAYWRIGHT_CHROMIUM: /usr/bin/google-chrome",
    "VITE_BASE: /OpenSesame/",
    `PAGES_VERIFY_OUT: \${{ runner.temp }}/${out}`,
    "if: always()",
    "uses: actions/upload-artifact@",
    `path: \${{ runner.temp }}/${out}/`,
  ])
    expect(job).toContain(line);
  expect(report).toBeDefined();
  expect(report).toContain(`${result}="\${{ needs.${id}.result }}"`);
  for (const state of ["success", "skipped", "failure", "cancelled"]) {
    const script = report.replace(
      /\$\{\{ needs\.([a-z0-9-]+)\.result \}\}/g,
      (_, jobId) => (jobId === id ? state : "success"),
    );
    const command = spawnSync("bash", ["-e", "-c", script], {
      encoding: "utf8",
    });
    expect(command.error).toBeUndefined();
    const accepted = state === "success" || state === "skipped";
    expect(command.status, command.stderr).toBe(accepted ? 0 : 1);
    if (!accepted) expect(command.stdout).toContain(state);
  }
});
