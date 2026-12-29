import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  areasForPaths,
  bundlePackageDirs,
  repoRootFromHere,
} from "./ci-changed-areas.mjs";

const root = repoRootFromHere();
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
    expect(dirs).toContain("apps/pages");
    expect(dirs).toContain("packages/app-core");
    expect(dirs).toContain("packages/vault-core");
    expect(dirs).toContain("packages/os-domain");
    expect(dirs).not.toContain("packages/control-plane");
    expect(dirs).not.toContain("packages/oauth-provider");
  });

  it("retains protected build reporters while the area classifier only gates CD", () => {
    const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
    for (const name of ["TypeScript", "Bundle budgets", "Rust"]) {
      expect(ci).toContain(`name: ${name}\n`);
    }
    expect(ci).toContain("needs.changes.outputs.typescript == 'true'");
    expect(ci).toContain("needs.changes.outputs.rust == 'true'");
    const complete = readFileSync(
      join(root, ".github/workflows/ci-prerelease-checks.yml"),
      "utf8",
    );
    expect(ci).not.toContain("ci-changed-areas.mjs");
    expect(complete).toContain("ci-changed-areas.mjs");
    expect(complete).toContain("needs.changes.outputs.mtls == 'true'");
    expect(complete).toContain("name: Prerelease gate");
    expect(ci.match(/ {4}if: always\(\)/g)).toHaveLength(3);
    expect(ci).toContain("ci-required-result.mjs");
  });
});
