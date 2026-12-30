import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { checkAppReady } from "./web-score-app.mjs";
import { originScoreTarget } from "./web-score-common.mjs";
import { inspectReport, runLighthouse } from "./web-score-lighthouse.mjs";

const targetUrl = new URL("https://example.test/OpenSesame/");
const startedAt = Date.now();
const options = {
  exitCode: 0,
  targetUrl,
  startedAt,
  formFactor: "mobile",
  expectApp: true,
};

it("does not attribute an origin score to an app path or query", () => {
  expect(originScoreTarget(new URL("https://example.test/"))).toBe(
    "https://example.test/",
  );
  expect(originScoreTarget(targetUrl)).toBeNull();
  expect(
    originScoreTarget(new URL("https://example.test/?view=app")),
  ).toBeNull();
});

function report(selector = "div.unlock > p.door__lede") {
  return {
    fetchTime: new Date(startedAt).toISOString(),
    finalUrl: targetUrl.href,
    configSettings: { formFactor: "mobile" },
    categories: Object.fromEntries(
      ["performance", "accessibility", "best-practices", "seo"].map((id) => [
        id,
        { score: 1, auditRefs: [{ id: `metric-${id}`, weight: 1 }] },
      ]),
    ),
    audits: {
      ...Object.fromEntries(
        ["performance", "accessibility", "best-practices", "seo"].map((id) => [
          `metric-${id}`,
          { scoreDisplayMode: "numeric" },
        ]),
      ),
      "largest-contentful-paint-element": {
        details: {
          items: [{ items: [{ node: { selector, snippet: "<p>" } }] }],
        },
      },
    },
  };
}

describe("Lighthouse report evidence", () => {
  it("accepts a fresh report for the real app on the requested form factor", () => {
    expect(inspectReport(report(), options).problems).toEqual([]);
  });

  it("rejects a placeholder or an unidentified largest paint", () => {
    expect(inspectReport(report("p.boot__status"), options).problems).toContain(
      "the largest paint was the startup placeholder, not the app",
    );
    const missing = report();
    missing.audits = {};
    expect(inspectReport(missing, options).problems).toContain(
      "could not identify the largest painted element",
    );
  });

  it("rejects incomplete runs and scored audits that errored", () => {
    const incomplete = report();
    incomplete.runWarnings = [
      "The page loaded too slowly; results may be incomplete.",
    ];
    incomplete.categories.performance.auditRefs = [
      { id: "interactive", weight: 1 },
    ];
    incomplete.audits.interactive = { scoreDisplayMode: "error" };
    const problems = inspectReport(incomplete, options).problems;
    expect(problems).toContain("scored audit failed: interactive");
    expect(
      problems.some((problem) => problem.includes("results may be incomplete")),
    ).toBe(true);
    delete incomplete.audits.interactive;
    expect(inspectReport(incomplete, options).problems).toContain(
      "scored audit missing: interactive",
    );
    incomplete.categories.seo.auditRefs = [];
    expect(inspectReport(incomplete, options).problems).toContain(
      "scored audits missing for category: seo",
    );
  });

  it("rejects the wrong page or form factor even when all scores are perfect", () => {
    const wrong = report();
    wrong.finalUrl = "https://example.test/other/";
    wrong.configSettings.formFactor = "desktop";
    const problems = inspectReport(wrong, options).problems;
    expect(problems.some((problem) => problem.includes("not mobile"))).toBe(
      true,
    );
    expect(
      problems.some((problem) =>
        problem.includes("not https://example.test/OpenSesame/"),
      ),
    ).toBe(true);
  });

  it("rejects a report whose fetch time is in the future", () => {
    const future = report();
    future.fetchTime = new Date(Date.now() + 60_000).toISOString();
    expect(
      inspectReport(future, options).problems.some((problem) =>
        problem.includes("stale or missing fetchTime"),
      ),
    ).toBe(true);
  });
});

function fakeLighthouse({ onTestFinished }, sample = false) {
  const dir = mkdtempSync(join(tmpdir(), "score-wrapper-test-"));
  onTestFinished(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });
  const argsPath = join(dir, "args.json");
  const portsPath = join(dir, "ports");
  vi.stubEnv("PATH", `${dir}:${process.env.PATH}`);
  vi.stubEnv("SCORE_TEST_ARGS", argsPath);
  vi.stubEnv("SCORE_TEST_PORTS", portsPath);
  vi.stubEnv("SCORE_TEST_COUNT", join(dir, "count"));
  writeFileSync(
    join(dir, "npm"),
    `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.writeFileSync(process.env.SCORE_TEST_ARGS, JSON.stringify(args));
fs.appendFileSync(process.env.SCORE_TEST_PORTS, args.find((arg) => arg.startsWith("--port=")) + "\\n");
const n = fs.existsSync(process.env.SCORE_TEST_COUNT) ? Number(fs.readFileSync(process.env.SCORE_TEST_COUNT)) + 1 : 1;
fs.writeFileSync(process.env.SCORE_TEST_COUNT, String(n));
const output = args.find((arg) => arg.startsWith("--output-path=")).slice(14);
const finalUrl = args.find((arg) => arg.startsWith("https://"));
const formFactor = args.includes("--preset=desktop") ? "desktop" : "mobile";
fs.writeFileSync(output, JSON.stringify({
  fetchTime: new Date().toISOString(), finalUrl, configSettings: { formFactor },
  categories: Object.fromEntries(["performance", "accessibility", "best-practices", "seo"].map((id) => [id, { score: ${sample} && id === "performance" && n === 1 ? 0.9 : 1, auditRefs: [{ id, weight: 1 }] }])),
  audits: Object.fromEntries(["performance", "accessibility", "best-practices", "seo"].map((id) => [id, { scoreDisplayMode: "numeric" }])),
}));
`,
    { mode: 0o755 },
  );

  return {
    argsPath,
    portsPath,
    run: (formFactor, withBrowser) =>
      runLighthouse({
        targetUrl,
        withBrowser,
        reportPath: join(dir, "report.json"),
        timeout: 10000,
        attempts: sample ? 2 : 1,
        children: new Set(),
        formFactor,
      }),
  };
}

it.skipIf(process.platform === "win32")(
  "invokes the pinned Lighthouse through npm exec for each form factor",

  async (context) => {
    const { argsPath, run } = fakeLighthouse(context);
    for (const formFactor of ["desktop", "mobile"]) {
      const result = await run(formFactor, (audit) => audit(1234));
      expect(result.passed).toBe(true);
      const args = JSON.parse(readFileSync(argsPath, "utf8"));
      expect(args.slice(0, 5)).toEqual([
        "exec",
        "--yes",
        "--package=lighthouse@12.8.2",
        "--",
        "lighthouse",
      ]);
      expect(args.includes("--preset=desktop")).toBe(formFactor === "desktop");
    }
  },
);

it.skipIf(process.platform === "win32")(
  "retains every attempt and does not pass by picking a favorable run",

  async (context) => {
    const { portsPath, run } = fakeLighthouse(context, true);
    let browsers = 0;
    const result = await run("mobile", (audit) => audit(1234 + browsers++));
    expect(result.passed).toBe(false);
    expect(browsers).toBe(2);
    expect(readFileSync(portsPath, "utf8").trim().split("\n")).toEqual([
      "--port=1234",
      "--port=1235",
    ]);
    expect(result.samples).toHaveLength(2);
    expect(
      result.samples.map((sample) => sample.categories.performance),
    ).toEqual([0.9, 1]);
    for (const sample of result.samples) {
      expect(JSON.parse(readFileSync(sample.reportPath, "utf8"))).toBeTruthy();
    }
  },
);

describe("the OpenSesame interaction browser", () => {
  it.each([
    { noSandbox: false, enabled: true },
    { noSandbox: true, enabled: false },
  ])(
    "enforces the requested sandbox setting: $enabled",
    async ({ noSandbox, enabled }) => {
      const browserType = {
        launch: vi.fn().mockRejectedValue(new Error("stop before navigation")),
      };
      await expect(
        checkAppReady({
          chrome: "/test/chromium",
          targetUrl,
          noSandbox,
          browserType,
        }),
      ).rejects.toThrow("stop before navigation");
      expect(browserType.launch).toHaveBeenLastCalledWith(
        expect.objectContaining({ chromiumSandbox: enabled }),
      );
    },
  );
});
