import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  allScopeLanes,
  loadCrateNodes,
  loadPackageNodes,
  planCrates,
  planPackages,
  repoRootFromHere,
  turboTestArgs,
} from "./ci-affected-tests.mjs";
import {
  chooseSuccessfulMainBaseline,
  resolveChangeScope,
} from "./ci-main-baseline.mjs";

const root = repoRootFromHere();
const packages = loadPackageNodes(root);
const crates = loadCrateNodes(root);
const ciOnly = [
  ".github/workflows/ci.yml",
  "scripts/lib/ci-affected-tests.mjs",
  "scripts/lib/ci-affected-graph.mjs",
  "scripts/lib/ci-affected-tests.test.mjs",
  "docs/contributing/README.md",
  "AGENTS.md",
];

function expectSelection(plan, included, excluded = []) {
  for (const name of included) expect(plan.packages).toContain(name);
  for (const name of excluded) expect(plan.packages).not.toContain(name);
}

describe("affected packages", () => {
  const packagePlan = (path) => planPackages([path], packages);
  const pages = "@opensesame/pages";
  const control = "@opensesame/control-plane";

  it("tests Pages for a Pages file and skips Identity", () => {
    const plan = packagePlan("apps/pages/src/main.tsx");
    expect(plan.scope).toBe("packages");
    expectSelection(plan, [pages], [control]);
    expect(plan.lintArtifacts).toBe(true);
    expect(plan.verifyExperience).toBe(true);
    expect(plan.verifyPackages).toContain(pages);
  });

  it.each([
    "tools/pwa-tailscale-native-http/source.json",
    "tools/pwa-tailscale-native-http/nativehttp.go",
    "tools/pwa-tailscale-native-http/prepare-distribution.mjs",
    "tools/pwa-tailscale-native-http/native-toolchain.patch",
  ])("tests the emitted Pages asset owner for native input %s", (path) => {
    const plan = packagePlan(path);
    expect(plan.scope).toBe("packages");
    expect(plan.packages).toEqual([pages]);
    expect(plan.verifyPackages).toContain(pages);
    expect(plan.lintArtifacts).toBe(true);
  });

  it("keeps native docs and adjacent unrelated tools outside the package suite", () => {
    for (const path of [
      "tools/pwa-tailscale-native-http/README.md",
      "tools/pwa-tailscale-native-http-extra/build.mjs",
    ]) {
      expect(packagePlan(path).scope).toBe("none");
    }
  });

  it("tests Pages when app-core changes", () => {
    const plan = packagePlan("packages/app-core/src/lib/vaults.ts");
    expectSelection(plan, ["@opensesame/app-core", pages], [control]);
  });

  it("does not test Pages when control-plane changes", () => {
    const plan = packagePlan("packages/control-plane/src/app.ts");
    expectSelection(plan, [control], [pages]);
  });

  it("tests vault consumers when conformance vectors change", () => {
    const plan = packagePlan("spec/conformance/vault-vectors.json");
    expectSelection(plan, ["@opensesame/vault-core", pages], [control]);
  });

  it("tests nothing in turbo for scripts, workflows, and docs", () => {
    const plan = planPackages(ciOnly, packages);
    expect(plan.scope).toBe("none");
    expect(plan.packages).toEqual([]);
    expect(plan.verifyExperience).toBe(false);
    expect(plan.lintArtifacts).toBe(false);
  });

  it("tests every package when the lockfile or turbo config changes", () => {
    for (const path of [
      "package-lock.json",
      "pnpm-workspace.yaml",
      "turbo.json",
      "tsconfig.json",
    ]) {
      expect(packagePlan(path).scope).toBe("all");
    }
    expect(packagePlan("package.json").lintArtifacts).toBe(true);
  });

  it("runs the auth artifact lint for its own files", () => {
    const plan = packagePlan("scripts/lib/static-auth-artifacts.test.mjs");
    expect(plan.scope).toBe("none");
    expect(plan.lintArtifacts).toBe(true);
  });
});

describe("affected crates", () => {
  const cratePlan = (path) => planCrates([path], crates);
  const store = "opensesame-sealed-store";
  const gateway = "opensesame-gateway";
  const domain = "opensesame-domain";

  it("tests sealed-store and its CLI and gateway dependents", () => {
    const plan = cratePlan("crates/sealed-store/src/lib.rs");
    expect(plan.scope).toBe("packages");
    expectSelection(
      plan,
      [store, "opensesame-cli", gateway],
      [domain, "opensesame-transport-security"],
    );
    expect(plan.bitwarden).toBe(true);
  });

  it("includes the gateway when domain changes", () => {
    const plan = cratePlan("crates/domain/src/lib.rs");
    expectSelection(plan, [domain, gateway]);
    expect(plan.bitwarden).toBe(true);
  });

  it("tests the whole workspace for the lockfile, spec, and a crate manifest is narrow", () => {
    expect(cratePlan("Cargo.lock")).toMatchObject({
      scope: "all",
      bitwarden: true,
    });
    expect(cratePlan("spec/connectors/catalog.json").scope).toBe("all");
    expect(cratePlan("Cargo.toml").scope).toBe("all");
    const manifest = cratePlan("crates/sealed-store/Cargo.toml");
    expect(manifest.scope).toBe("packages");
    expectSelection(manifest, [store, gateway], [domain]);
  });

  it("tests nothing for docs, fuzz fixtures, and TypeScript-only paths", () => {
    for (const paths of [
      ["docs/adr/0090.md", "AGENTS.md"],
      ["tests/fuzz/cargo/fuzz_targets/foo.rs"],
      ciOnly,
      ["apps/pages/src/main.tsx"],
    ])
      expect(planCrates(paths, crates).scope).toBe("none");
    expect(cratePlan("clippy.toml").scope).toBe("all");
  });
});

describe("scope all", () => {
  it("finishes typecheck before running one package at a time", () => {
    const turbo = ["exec", "--", "turbo", "run", "test", "--concurrency=1"];
    expect(turboTestArgs()).toEqual(turbo);
    const npm = (args) => ({ command: "npm", args });
    expect(allScopeLanes()).toEqual([
      [npm(["run", "typecheck"]), npm(turboTestArgs())],
    ]);
  });
});

describe("workflow wiring", () => {
  it("keeps the keyboard journey between the bundle and rust jobs", () => {
    const read = (name) =>
      readFileSync(join(root, ".github/workflows", name), "utf8");
    const workflow = read("ci.yml");
    const complete = read("ci-prerelease-checks.yml");
    const bundle = complete.split("  bundle:")[1]?.split("  rust:")[0];
    expect(bundle).toContain("npm run verify:keyboard -w @opensesame/pages");
    for (const command of ["plan-ts", "run-ts", "plan-cargo", "run-cargo"]) {
      expect(workflow).toContain(`ci-affected-builds.mjs ${command}`);
    }
    expect(workflow).toContain("name: Rust\n");
    expect(workflow).toContain("name: Bundle budgets\n");
  });
});

const sha = (n) => n.toString(16).padStart(40, "0");
const repo = "owner/repo";
const run = (n, extra = {}) => ({
  id: n,
  event: "push",
  head_branch: "main",
  path: ".github/workflows/ci.yml",
  status: "completed",
  conclusion: "success",
  head_repository: { full_name: repo },
  head_sha: sha(n),
  created_at: "2026-10-20T00:00:00Z",
  ...extra,
});
const distance = (base, head) =>
  Number.parseInt(head, 16) - Number.parseInt(base, 16);
const options = {
  headSha: sha(5),
  currentRunId: 5,
  repository: repo,
  cutoff: "2026-10-21T00:00:00Z",
  isAncestor: (base, head) => distance(base, head) > 0,
  distance,
};

describe("main uses a successful checked ancestor", () => {
  const choose = (...runs) => chooseSuccessfulMainBaseline(runs, options);
  it("includes pushes whose runs were cancelled, failed or coalesced", () => {
    const baseline = choose(
      run(4, { conclusion: "cancelled" }),
      run(3, { conclusion: "failure" }),
      run(1),
    );
    // Push 5's event.before would be 4 and omit the unverified changes at 2–4.
    expect(baseline).toBe(sha(1));
  });
  it("orders by source ancestry rather than completion order", () => {
    expect(choose(run(1), run(4), run(2))).toBe(sha(4));
  });
  it.each([
    { event: "pull_request" },
    { event: "workflow_dispatch" },
    { head_branch: "topic" },
    { path: ".github/workflows/unrelated.yml" },
    { status: "in_progress" },
    { head_repository: { full_name: "fork/repo" } },
    { head_sha: "not-a-sha" },
    { created_at: "2026-10-22T00:00:00Z" },
    { created_at: "invalid" },
  ])("rejects unrelated or unfinished evidence %j", (extra) => {
    expect(choose(run(4, extra), run(1))).toBe(sha(1));
  });
  it("cannot use the current run, the same source or a descendant as its baseline", () => {
    expect(choose(run(5), run(6), run(4, { id: 5 }))).toBe("");
  });
  it("falls back to all fast checks when there is no verified ancestor", async () => {
    const push = {
      GITHUB_EVENT_NAME: "push",
      GITHUB_REF: "refs/heads/main",
      GITHUB_SHA: sha(5),
    };
    const scope = await resolveChangeScope(push, async () => "");
    expect(scope).toEqual({ base_sha: "", head_sha: sha(5), scope: "all" });
  });
  it("keeps PR and merge-group base/head without querying main run history", async () => {
    const base = sha(1);
    const head = sha(4);
    const unexpected = () => {
      throw new Error("unexpected query");
    };
    for (const event of ["pull_request", "merge_group"]) {
      const env = { GITHUB_EVENT_NAME: event, BASE_SHA: base, HEAD_SHA: head };
      const scope = await resolveChangeScope(env, unexpected);
      expect(scope).toEqual({ base_sha: base, head_sha: head, scope: "diff" });
    }
  });
});
