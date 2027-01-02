import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vitest";
import {
  CARGO_SHARD_COUNT,
  applyCargoShard,
  buildCommand,
  cargoPlanMembers,
  featurePairsInManifest,
  loadCargoFeaturePairs,
  partitionCargoMembers,
  planBuildCrates,
  planBuildPackages,
  readBuildPlan,
  shardIndexesForPlan,
} from "./ci-affected-builds.mjs";
import {
  loadCrateNodes,
  loadPackageNodes,
  repoRootFromHere,
} from "./ci-affected-graph.mjs";

const workspace = repoRootFromHere();
const packageNodes = loadPackageNodes(workspace);
const crateNodes = loadCrateNodes(workspace);
const packagePlan = (...paths) => planBuildPackages(paths, packageNodes);
const cratePlan = (path) => planBuildCrates([path], crateNodes);
const turboBuild = ["exec", "--", "turbo", "run", "build", "--concurrency=4"];

const graph = [
  { name: "shared", dir: "packages/shared", deps: [] },
  { name: "service", dir: "packages/service", deps: ["shared"] },
  { name: "app", dir: "apps/app", deps: ["service"] },
  { name: "unrelated", dir: "packages/unrelated", deps: [] },
];

test("builds changed packages and transitive consumers, leaving unrelated work out", () => {
  const plan = planBuildPackages(["packages/shared/src/index.ts"], graph);
  assert.equal(plan.scope, "packages");
  assert.deepEqual(plan.packages, ["app", "service", "shared"]);
  const command = buildCommand("packages", plan);
  assert.equal(command.command, "npm");
  assert.deepEqual(command.args, [
    ...turboBuild,
    "--filter=app",
    "--filter=service",
    "--filter=shared",
  ]);
});

test("a Pages push keeps its planned build even when origin/main has advanced", () => {
  const plan = packagePlan(
    "apps/pages/src/components/record-workspace-state.ts",
  );
  assert.equal(plan.scope, "packages");
  const { args } = buildCommand("packages", plan);
  assert.ok(args.includes("--filter=@opensesame/pages"));
  assert.ok(args.every((arg) => !arg.includes("...[")));
});

test("CD-only paths do not select trunk TypeScript builds", () => {
  const plan = packagePlan(
    "scripts/release/cd-pwa-preview-smoke/run.mjs",
    "apps/pages/scripts/duress/find-chromium.mjs",
    "scripts/ci/ensure-chrome-headless-shell.mjs",
  );
  assert.equal(plan.scope, "none");
  assert.deepEqual(plan.packages, []);
});

test("a browser SDK pin change rebuilds Pages and invalidates its cache", () => {
  const pins = "scripts/lib/ai-browser-sdk.json";
  const plan = packagePlan(pins);
  assert.equal(plan.scope, "packages");
  assert.ok(plan.packages.includes("@opensesame/pages"));
  const turbo = JSON.parse(readFileSync(join(workspace, "turbo.json"), "utf8"));
  assert.ok(turbo.globalDependencies.includes(pins));
});

test("network harness, budgets and core transport changes select the Pages gate", () => {
  for (const path of [
    "apps/pages/scripts/lib/static-origin-harness.mjs",
    "apps/pages/scripts/lib/network-budgets.mjs",
    "packages/app-core/src/lib/network-transport.ts",
  ]) {
    assert.ok(packagePlan(path).packages.includes("@opensesame/pages"), path);
  }
});

test("the real package and Cargo graphs include downstream deployables", () => {
  const packages = packagePlan("packages/app-core/src/lib/vaults.ts");
  assert.ok(packages.packages.includes("@opensesame/pages"));
  assert.ok(!packages.packages.includes("@opensesame/control-plane"));
  const crates = cratePlan("crates/sealed-store/src/lib.rs");
  assert.ok(crates.packages.includes("opensesame-cli"));
  assert.ok(crates.packages.includes("opensesame-gateway"));
  assert.ok(!crates.packages.includes("opensesame-domain"));
});

test("the SQL workspace alias reaches storage and its transitive consumers", () => {
  const plan = cratePlan("crates/sql/src/lib.rs");
  for (const name of [
    "opensesame-sql",
    "opensesame-storage",
    "opensesame-gateway",
    "opensesame-cli",
  ]) {
    assert.ok(plan.packages.includes(name), name);
  }
});

test("Cargo dependency aliases resolve inline, dotted and target-specific table declarations", () => {
  const root = mkdtempSync(join(tmpdir(), "affected-crate-aliases-"));
  const dependencies = {
    engine: "",
    inline: "[dependencies]\nsqlx = { workspace = true }\n",
    dotted: "[build-dependencies]\nsqlx.workspace = true\n",
    table:
      '[target.\'cfg(unix)\'.dependencies.local_database]\npackage = "opensesame-engine"\npath = "../engine"\n',
    direct:
      '[dev-dependencies]\ndatabase = { package = "opensesame-engine", path = "../engine" }\n',
    inherited:
      "[target.'cfg(unix)'.build-dependencies.database]\nworkspace = true\n",
    unrelated: "",
  };
  try {
    const members = Object.keys(dependencies).map((name) => `"crates/${name}"`);
    writeFileSync(
      join(root, "Cargo.toml"),
      `[workspace]
members = [${members.join(", ")}]
[workspace.dependencies]
sqlx = { package = "opensesame-engine", path = "crates/engine" }
[workspace.dependencies.database]
package = "opensesame-engine"
path = "crates/engine"
`,
    );
    for (const [name, deps] of Object.entries(dependencies)) {
      const dir = join(root, "crates", name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "Cargo.toml"),
        `[package]\nname = "opensesame-${name}"\n${deps}`,
      );
    }
    const plan = planBuildCrates(
      ["crates/engine/src/lib.rs"],
      loadCrateNodes(root),
    );
    assert.deepEqual(plan.packages, [
      "opensesame-direct",
      "opensesame-dotted",
      "opensesame-engine",
      "opensesame-inherited",
      "opensesame-inline",
      "opensesame-table",
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Cargo compilation selects reverse dependents without test targets", () => {
  const plan = planBuildCrates(["packages/shared/src/lib.rs"], graph);
  assert.deepEqual(plan.packages, ["app", "service", "shared"]);
  assert.deepEqual(buildCommand("cargo", plan), {
    command: "cargo",
    args: ["build", "--locked", "-p", "app", "-p", "service", "-p", "shared"],
  });
  assertWorkspaceBuild();
});

test("docs, CI plumbing and lint-only configuration do not start builds", () => {
  const paths = [
    "AGENTS.md",
    "docs/operators/ci-promotion.md",
    "spec/README.md",
    ".github/workflows/ci.yml",
    "scripts/lib/ci-affected-builds.mjs",
    "biome.json",
    "clippy.toml",
    "rustfmt.toml",
    "deny.toml",
  ];
  for (const plan of [
    planBuildPackages(paths, graph),
    planBuildCrates(paths, graph),
  ]) {
    assert.equal(plan.scope, "none");
    assert.equal(buildCommand("packages", plan), undefined);
    assert.equal(buildCommand("cargo", plan), undefined);
  }
});

test("shared compiler, dependency and embedded-spec inputs compile the whole graph", () => {
  for (const path of [
    "package.json",
    "package-lock.json",
    "pnpm-workspace.yaml",
    "turbo.json",
    "tsconfig.base.json",
    ".npmrc",
    "patches/dependency.patch",
    "spec/wit/host.wit",
  ]) {
    assert.equal(planBuildPackages([path], graph).scope, "all", path);
  }
  for (const path of [
    "Cargo.toml",
    "Cargo.lock",
    "rust-toolchain.toml",
    "spec/wit/host.wit",
  ]) {
    assert.equal(planBuildCrates([path], graph).scope, "all", path);
  }
  assert.deepEqual(buildCommand("packages", { scope: "all", packages: [] }), {
    command: "npm",
    args: turboBuild,
  });
});

test("workspace builds do not hide a separate no-emit typecheck", () => {
  const manifest = (dir) =>
    JSON.parse(readFileSync(join(workspace, dir, "package.json"), "utf8"));
  for (const node of packageNodes) {
    const pkg = manifest(node.dir);
    if (!pkg.scripts?.build) continue;
    assert.doesNotMatch(pkg.scripts.build, /\btsc\b[^&]*--noEmit/, node.name);
    assert.doesNotMatch(
      pkg.scripts.build,
      /\b(?:npm|npm)(?:\s+run)?\s+typecheck\b/,
      node.name,
    );
  }
  for (const dir of ["apps/pages", "examples/rp-alpha", "examples/rp-beta"]) {
    const pkg = manifest(dir);
    assert.match(pkg.scripts.typecheck, /tsc\s+--noEmit/, dir);
  }
});

test("invalid empty selections fail instead of reporting a successful skipped build", () => {
  for (const kind of ["packages", "cargo"]) {
    assert.throws(
      () => buildCommand(kind, { scope: "packages", packages: [] }),
      /empty/,
    );
  }
});

test("removed package manifests trigger compilation instead of disappearing from the graph", () => {
  const root = mkdtempSync(join(tmpdir(), "affected-builds-"));
  const git = (...args) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Tyler Kendrick",
        "-c",
        "user.email=145080887+Tyler-R-Kendrick@users.noreply.github.com",
        "-c",
        "core.hooksPath=/dev/null",
        ...args,
      ],
      { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    ).trim();
  try {
    writeFileSync(
      join(root, "pnpm-workspace.yaml"),
      'packages:\n  - "packages/*"\n',
    );
    for (const pkg of [
      { name: "shared" },
      { name: "service", dependencies: { shared: "workspace:*" } },
    ]) {
      const dir = join(root, "packages", pkg.name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "package.json"), JSON.stringify(pkg));
    }
    git("init");
    git("add", ".");
    git("commit", "-m", "fixture base");
    const base = git("rev-parse", "HEAD");
    git("rm", "-r", "packages/shared");
    git("commit", "-m", "remove dependency");
    const head = git("rev-parse", "HEAD");
    assert.equal(readBuildPlan(root, "packages", base, head).scope, "all");
    assert.equal(readBuildPlan(root, "packages", head, head).scope, "none");
    assert.equal(readBuildPlan(root, "packages", "missing", head).scope, "all");
    assert.equal(
      readBuildPlan(root, "cargo", base, "f".repeat(40)).scope,
      "all",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function assertWorkspaceBuild() {
  assert.deepEqual(buildCommand("cargo", { scope: "all", packages: [] }), {
    command: "cargo",
    args: ["build", "--locked", "--workspace"],
  });
}

// Exercise the planner exports used by the trunk workflow.
function checkShards(plan, names, pairs) {
  const count = CARGO_SHARD_COUNT;
  const parts = partitionCargoMembers([...names], count, pairs);
  const members = parts.flat();
  assert.deepEqual(members.toSorted(), names.toSorted());
  const seen = new Set();
  for (const name of members) {
    assert.equal(seen.has(name), false, name);
    seen.add(name);
  }
  const shard = (index) => applyCargoShard(plan, names, index, count, pairs);
  return {
    parts,
    shard,
    indexes: shardIndexesForPlan(plan, names, count, pairs),
    shardOf: (name) => parts.findIndex((part) => part.includes(name)),
  };
}

function builtMembers(command) {
  assert.equal(command.args.includes("--workspace"), false);
  return command.args.flatMap((arg, at) =>
    arg === "-p" ? [command.args[at + 1]] : [],
  );
}

test("cargo shards cover today's package set and keep feature edges together", () => {
  const all = { scope: "all", packages: [], bitwarden: true };
  const names = ["app", "lib", "other", "solo"];
  const { parts, shard, shardOf, indexes } = checkShards(all, names, [
    ["lib", "app"],
  ]);
  assert.equal(parts.length, CARGO_SHARD_COUNT);
  assert.equal(parts[shardOf("app")].includes("lib"), true);
  assert.equal(indexes.includes(0), true);
  const built = indexes.flatMap((index) => {
    const command = buildCommand("cargo", shard(index));
    return command ? builtMembers(command) : [];
  });
  assert.deepEqual(built.sort(), names);
  assertWorkspaceBuild();
  assert.equal(shard(3).scope, "none");
  assert.equal(buildCommand("cargo", shard(3)), undefined);
});

test("dev-dependency features are not cargo-build edges", () => {
  const members = new Set(["app", "lib", "devlib"]);
  const manifest = `# leading note so the name is not in the preamble
[package]
name = "app"
[dependencies]
lib = { path = "../lib", features = ["extra"] }
[dev-dependencies]
devlib = { path = "../devlib", features = ["only-dev"] }
`;
  const pairs = featurePairsInManifest(manifest, members);
  assert.deepEqual(pairs, [["app", "lib"]]);
});

test("the workspace partition builds every member exactly once", () => {
  const pairs = loadCargoFeaturePairs(workspace);
  const plan = planBuildCrates(["Cargo.toml"], crateNodes);
  assert.equal(plan.scope, "all");
  const names = cargoPlanMembers(plan, crateNodes, workspace);
  assert.ok(names.includes("opensesame-nats-callout"));
  assert.ok(names.length >= crateNodes.length);
  const { indexes, shardOf, shard } = checkShards(plan, names, pairs);
  for (const [left, right] of pairs) {
    assert.equal(shardOf(left), shardOf(right), `${left} -> ${right}`);
  }
  const selected = indexes.flatMap((index) => {
    const command = buildCommand("cargo", shard(index));
    assert.notEqual(command, undefined);
    return builtMembers(command);
  });
  assert.deepEqual(selected.sort(), names.toSorted());
});
