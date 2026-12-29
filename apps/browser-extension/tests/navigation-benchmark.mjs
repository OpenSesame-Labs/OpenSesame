// Run after npm run build. Playwright operates only the extension UI.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { chromium } from "playwright";

const extension = resolve(".output/chrome-mv3");
const profile = await mkdtemp(join(tmpdir(), "route-profile-"));
const fixtures = [];
const results = [];
let context, page;
async function launch() {
  context = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM,
    channel: "chromium",
    args: [
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
    ],
  });
  const worker =
    context.serviceWorkers()[0] ??
    (await context.waitForEvent("serviceworker", { timeout: 10000 }));
  page = await context.newPage();
  page.setDefaultTimeout(4500);
  page.on("pageerror", (error) => console.error(error.message));
  await page.goto(
    `chrome-extension://${new URL(worker.url()).host}/options.html`,
  );
}
async function fixture(kind) {
  const proc = spawn(
    process.env.AUTH_PYTHON ?? "python3",
    ["tests/navigation_service.py", kind],
    { stdio: ["pipe", "pipe", "inherit"] },
  );
  fixtures.push(proc);
  const lines = createInterface({ input: proc.stdout })[Symbol.asyncIterator]();
  const read = async () => JSON.parse((await lines.next()).value);
  const { origin, goal } = await read();
  const terminal = await fetch(origin + goal, { redirect: "error" });
  assert.equal(terminal.status, 200);
  assert.match(await terminal.text(), /type=["']password["']/i);
  return {
    origin,
    goal,
    kind,
    async load(routes) {
      proc.stdin.write(`${JSON.stringify(routes)}\n`);
      return read();
    },
  };
}
const slug = () => `/p${randomBytes(7).toString("hex")}`;
function menu(path, label) {
  const links = [
    ["About", slug()],
    ["Help", slug()],
    ["Privacy", slug()],
  ];
  links.splice(randomInt(4), 0, [label, path]);
  return (
    '<header><a href="https://outside.invalid/">Sign in</a></header><nav>' +
    links
      .map(([text, url]) => `<a href="${url}"><span>${text}</span></a>`)
      .join(" ") +
    "</nav>"
  );
}
function generate(service, depth) {
  const paths = Array.from({ length: depth }, slug);
  const start = paths[0];
  const initial = Object.fromEntries(
    paths.map((path, i) => [
      path,
      menu(
        paths[i + 1] ?? service.goal,
        ["Log in", "Login", "Sign in"][randomInt(3)],
      ),
    ]),
  );
  const bridge = slug();
  const label = ["Library desk", "Member area", "Staff access"][randomInt(3)];
  const changed = {
    ...initial,
    [paths.at(-2)]: menu(bridge, "Sign in"),
    [bridge]: menu(service.goal, label),
  };
  const challenge = {
    ...changed,
    [bridge]: `<h1>Verify you are human</h1>${menu(service.goal, "Login")}`,
  };
  const retired = slug();
  const identical = `${menu(retired, "Login")}<a href="${bridge}">${label}</a>`;
  const live = {
    ...changed,
    [paths.at(-2)]: identical,
    [retired]: menu(service.goal, "Login"),
  };
  const gone = { ...live, [retired]: null };
  return {
    service,
    depth,
    start,
    initial,
    changed,
    challenge,
    label,
    live,
    gone,
  };
}

async function check(test, phase, expected, save = true) {
  const { service, start, label } = test;
  const { origin, goal, kind } = service;
  await page.getByLabel("Start page", { exact: true }).fill(origin + start);
  await page
    .getByLabel(/^Sign-in page/)
    .fill(process.env.PIN_GOAL ? origin + goal : "");
  const button = (name) => page.getByRole("button", { name, exact: true });
  const review = page.locator("#route-review");
  const begin = performance.now();
  await button("Check route").click();
  try {
    if (expected.includes("human")) {
      await review.getByText(/local model needs your help/).waitFor();
      await review
        .getByRole("button", { name: new RegExp(`^${label}`) })
        .click();
    }
    if (phase === "challenge") await review.getByText(/Stopped/).waitFor();
    else {
      if (expected.some((step) => step !== "saved"))
        await button(save ? "Confirm and save" : "Do not save").click();
      await review.getByRole("link").waitFor();
      assert.equal(
        await review.getByRole("link").getAttribute("href"),
        origin + goal,
      );
      if (save)
        assert.match(
          await review.innerText(),
          /Route saved|Saved route checked/,
        );
    }
    const steps = (
      await page.locator("#route-history li").allTextContents()
    ).map(
      (row) =>
        ({ "Local model": "ai", Saved: "saved", "Your choice": "human" })[
          row.split(" → ")[0]
        ],
    );
    assert.deepEqual(steps, expected);
    results.push({
      kind,
      depth: test.depth,
      phase,
      steps,
      ms: Math.round(performance.now() - begin),
    });
    console.log(kind, test.depth, phase, steps.join("/"));
  } catch (error) {
    console.error(
      kind,
      phase,
      await review.innerText(),
      await page.locator("#route-history").innerText(),
    );
    throw error;
  }
}
const repeat = (n, step = "saved") => Array(n).fill(step);
try {
  await launch();
  const tests = [];
  for (const kind of ["admin", "allauth", "flask"]) {
    const service = await fixture(kind);
    for (const depth of [2, 3, 4, 5]) {
      const test = generate(service, depth);
      tests.push(test);
      await service.load(test.initial);
      await check(test, "cold", repeat(depth, "ai"));
      await check(test, "replay", repeat(depth));
      await service.load(test.changed);
      const corrected = [...repeat(depth - 2), "ai", "human"];
      await check(test, "discard", corrected, false);
      await check(test, "correction", corrected);
      await service.load(test.live);
      await check(test, "before-retirement", [
        ...repeat(depth - 2),
        "ai",
        "ai",
      ]);
      await service.load(test.gone);
      await check(test, "retired", [...repeat(depth - 1), "human", "saved"]);
      await check(test, "repaired", repeat(depth));
      const before = await service.load(test.challenge);
      await check(test, "challenge", repeat(depth - 1));
      const after = await service.load(test.initial);
      assert.equal(after.goal, before.goal);
      await check(test, "original", repeat(depth));
    }
  }
  await context.close();
  await launch();
  for (const test of tests) {
    const { service, depth } = test;
    await service.load(test.changed);
    await check(test, "restart", repeat(depth));
    await service.load(test.gone);
    await check(test, "repair-restart", repeat(depth));
    const stats = await service.load({});
    assert.equal(stats.unexpected + stats.cookies + stats.posts, 0);
  }
  await writeFile(
    process.argv[2] ?? join(tmpdir(), "navigation-results.json"),
    JSON.stringify(
      {
        scope:
          "Chrome MV3 public HTML only. Random local routes, stock sign-in views, simulated human choices, ms includes UI automation.",
        pinned: Boolean(process.env.PIN_GOAL),
        results,
      },
      null,
      2,
    ),
  );
} finally {
  for (const proc of fixtures) proc.stdin.end();
  await context?.close();
  await rm(profile, { recursive: true, force: true });
}
