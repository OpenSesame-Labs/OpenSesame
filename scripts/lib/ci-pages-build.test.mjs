import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRootFromHere } from "./ci-changed-areas.mjs";
import { driverReach, gatesForPaths } from "./ci-gates.mjs";
import { buildSteps } from "./ci-pages-build.mjs";

const root = repoRootFromHere();
const read = (path) => readFileSync(join(root, path), "utf8");
const ci = read(".github/workflows/ci-prerelease-checks.yml");
const pages = JSON.parse(read("apps/pages/package.json")).scripts;

// Stop at the next job so a neighboring walk cannot satisfy a missing step.
function jobBody(name) {
  const body = ci.split(`\n  ${name}:\n`)[1];
  if (!body) throw new Error(`missing job ${name}`);
  return body.split(/\n {2}[\w-]+:\n/)[0];
}

function expectWalk(name, gate, result) {
  const job = jobBody(name);
  expect(job).toContain("needs: [changes, admit]");
  expect(job).toContain(`if: needs.changes.outputs.${gate} == 'true'`);
  expect(job).toContain("node .ci-control/scripts/lib/ci-pages-build.mjs");
  const check = jobBody("bundle-check");
  expect(check).toMatch(
    new RegExp(String.raw`needs: \[[^\]]*\b${name}\b[^\]]*\]`),
  );
  expect(check).toContain(`${result}="\${{ needs.${name}.result }}"`);
  expect(check).toMatch(
    new RegExp(
      String.raw`case "\$${result}" in\n\s+success\|skipped\) ;;\n\s+\*\) echo[^\n]*; exit 1 ;;`,
    ),
  );
  return job;
}

describe("ci pages build", () => {
  it("uses the package build without adding a standalone typecheck", () => {
    const steps = buildSteps(pages.build);
    expect(steps).toContain("vite build");
    expect(steps).not.toContain("tsc --noEmit");
    expect(pages.build).not.toContain("tsc --noEmit");
    expect(pages.typecheck).toBe("tsc --noEmit");
    expect(steps.length).toBe(pages.build.split("&&").length);
  });

  it("drops only the typecheck", () => {
    expect(buildSteps("a && tsc --noEmit && b")).toEqual(["a", "b"]);
  });
});

describe("the tutorial walk's CI job", () => {
  it("runs the tutorial walk in its own job per width, gated on the bundle area, and Bundle budgets still reports it", () => {
    const job = expectWalk("tutorials-e2e", "tutorials", "tutorials");
    const bundle = ci.split("  bundle:")[1]?.split("  push-e2e:")[0] ?? "";
    // Out of the twenty-minute bundle job, which the walk would not fit in.
    expect(bundle).not.toContain("verify:tutorials");
    expect(job).toContain("npm run verify:tutorials -w @opensesame/pages");
    expect(job).toContain("TUTORIALS_WIDTHS: ${{ matrix.width }}");
    expect(job).toContain("width: [1280, 390]");
    // A third of the library per leg: the first third also walks the passes
    // that are not a tutorial, so each runs in exactly one leg.
    expect(job).toContain('shard: ["1/3", "2/3", "3/3"]');
    expect(job).toContain("TUTORIALS_SHARD: ${{ matrix.shard }}");
  });
});

describe("the live join walk's CI job (ADR 0150)", () => {
  const job = jobBody("live-join-e2e");
  it("is one shard per owner browser, each walking every joiner browser", () => {
    expect(job).toContain("owner: [chromium, firefox, webkit]");
    expect(job).toContain("LIVE_OWNER: ${{ matrix.owner }}");
    expect(job).toContain("LIVE_JOINERS: chromium,firefox,webkit");
    expect(job).toContain("fail-fast: false");
    expect(job).toContain(pages["verify:live-join"]);
  });

  it("runs the pinned SDK's preinstalled browsers without an apt mirror", () => {
    const sdk = JSON.parse(read("package.json")).devDependencies[
      "@playwright/test"
    ];
    const image = job.match(
      /LIVE_JOIN_IMAGE: mcr\.microsoft\.com\/playwright:v(\d+\.\d+\.\d+)-noble@sha256:[0-9a-f]{64}\b/,
    );
    expect(image?.[1]).toBe(sdk);
    expect(job.match(/\.version,\s*["']([^"']+)["']/)?.[1]).toBe(sdk);
    expect(job).toContain(' --user "$(id -u):$(id -g)"');
    expect(job).toContain("runs-on: ubuntu-24.04");
    expect(job).toContain("timeout-minutes: 50");
    expect(job).not.toContain("PLAYWRIGHT_CHROMIUM");
    expect(job).not.toContain("install --with-deps");
  });

  it("builds every server and both Pages builds the walks need, and fails rather than skip", () => {
    expect(job).toContain("install_args: go");
    expect(job).not.toContain("actions/setup-go");
    expect(job).not.toContain("go-version-file:");
    expect(job).toContain("npm run test:live-fixtures");
    expect(job).toContain("npm run build:live-dedicated -w @opensesame/pages");
    expect(job).not.toContain("LIVE_SCENARIOS");
    expect(job).not.toContain("LIVE_CARRIERS");
    expect(job).not.toContain("continue-on-error");
  });

  it("pins every action it uses to a commit", () => {
    for (const [, ref] of job.matchAll(/uses: [^@\s]+@(\S+)/g))
      expect(ref).toMatch(/^[0-9a-f]{40}$/);
  });

  it("keeps the walk's artifacts on a failure", () => {
    expect(job).toContain("if: failure()");
    expect(job).toContain("path: artifacts/live-join/");
  });

  it("runs only when the diff reaches it, and Bundle budgets reports it", () => {
    expectWalk("live-join-e2e", "live_join", "live");
  });
});

describe("what starts the live join walk", () => {
  const reach = driverReach(root);
  const gatesOf = (...paths) => [...gatesForPaths(paths, reach)];

  it("its driver, the walks it imports and the servers it runs", () => {
    for (const helper of ["live-engines", "live-join-relayed"])
      expect(gatesOf(`apps/pages/scripts/lib/${helper}.mjs`)).toContain(
        "live-join",
      );
    for (const fixture of [
      "apps/pages/scripts/verify-live-join.mjs",
      "scripts/test/live-turn/main.go",
      "scripts/test/live-turn/go.sum",
      "scripts/test/live-fixtures.sh",
      "scripts/mtls/mtls-fixtures.sh",
    ])
      expect(gatesOf(fixture), fixture).toEqual(["live-join"]);
  });

  it("the live session code, the screens a joiner meets and the shared controls", () => {
    for (const path of [
      "packages/app-core/src/lib/live/guest.ts",
      "apps/pages/src/modules/sharing.live/LiveRoutesPanel.tsx",
      "apps/pages/src/components/CipherWordmark/use-cipher-lifecycle.ts",
      "apps/pages/src/sections/settings/files/VirtualFileEditor.tsx",
      "packages/app-core/src/sections/settings/live-transport-files.ts",
    ])
      expect(gatesOf(path), path).toContain("live-join");
  });

  it("not prose, tests, or a settings panel the walk never opens", () => {
    expect(gatesOf("docs/operators/live-sessions.md")).toEqual([]);
    expect(gatesOf("packages/app-core/src/lib/live/guest.test.ts")).toEqual([]);
    expect(
      gatesOf("apps/pages/src/sections/settings/security/Row.tsx"),
    ).not.toContain("live-join");
  });

  it("counts a server's source although it is outside the Pages build", async () => {
    const { bundlePackageDirs, pushPackageDirs, selectGates } = await import(
      "./ci-changed-areas.mjs"
    );
    expect([
      ...selectGates(
        root,
        ["scripts/test/live-turn/main.go"],
        bundlePackageDirs(root),
        pushPackageDirs(root),
      ),
    ]).toEqual(["live-join"]);
  });
});
