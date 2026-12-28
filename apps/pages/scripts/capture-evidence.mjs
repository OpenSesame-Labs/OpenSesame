/**
 * Compare the same journey from base and branch builds. EVIDENCE_DIST uses
 * a separate base worktree while keeping the source checkout intact:
 *
 *   EVIDENCE_DIST=<base-worktree>/apps/pages/dist \
 *     node apps/pages/scripts/capture-evidence.mjs capture before <journey.json>
 *   node apps/pages/scripts/capture-evidence.mjs capture after <journey.json>
 *   node apps/pages/scripts/capture-evidence.mjs compose <journey.json>
 *
 * Journeys and comparisons live under ignored work/evidence, never beside
 * approved current evidence. `capture current` writes a fresh current/ candidate
 * of after-state screenshots; add its README and obtain approval before promotion.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stubJourneyBridge } from "./lib/capture-bridge-steps.mjs";
import { capabilitySteps } from "./lib/capture-capability-steps.mjs";
import { stubJourneyIdentity } from "./lib/capture-ceremony-steps.mjs";
import { extraSteps } from "./lib/capture-extra-steps.mjs";
import { fieldSteps } from "./lib/capture-field-steps.mjs";
import { openHarness } from "./lib/capture-harness.mjs";
import { holdSteps } from "./lib/capture-hold-steps.mjs";
import { inboxSteps } from "./lib/capture-inbox-steps.mjs";
import { liveJoinSteps, viewOf } from "./lib/capture-live-join-steps.mjs";
import { livePolicySteps } from "./lib/capture-live-policy-steps.mjs";
import { liveSteps } from "./lib/capture-live-steps.mjs";
import { metricsSteps } from "./lib/capture-metrics-steps.mjs";
import { stubJourneyDaemon } from "./lib/capture-plugin-steps.mjs";
import { pushSteps } from "./lib/capture-push-steps.mjs";
import { readSteps } from "./lib/capture-read-steps.mjs";
import { scopedSteps } from "./lib/capture-scoped-steps.mjs";
import { prepareScreen, tabStep } from "./lib/capture-tab-step.mjs";
import { vaultSteps } from "./lib/capture-vault-steps.mjs";
import { captureShotsDirectory } from "./lib/evidence-paths.mjs";
import { doorGuest } from "./lib/front-door.mjs";
import { phoneContext } from "./lib/mobile-contract.mjs";
import { sealLocalOnly } from "./lib/pages-journey.mjs";
import { switchSteps } from "./lib/switch-steps.mjs";
import { tapStep } from "./lib/tap-step.mjs";
import { composeSheet } from "./lib/visual-evidence.mjs";

const [mode, ...rest] = process.argv.slice(2);
const journeyPath = rest[rest.length - 1];
const label = mode === "capture" ? rest[0] : null;
const current = label === "current";

if (
  !["capture", "compose"].includes(mode) ||
  !journeyPath ||
  (mode === "capture" && !["before", "after", "current"].includes(label))
) {
  console.error(
    "usage: capture-evidence.mjs capture <before|after|current> <journey.json>",
  );
  console.error("       capture-evidence.mjs compose <journey.json>");
  process.exit(2);
}

const journey = JSON.parse(fs.readFileSync(journeyPath, "utf8"));
const root = path.resolve(path.dirname(journeyPath), journey.out ?? ".");
// Promote reviewed current-state scratch via scripts/dev/promote-evidence.mjs.
const repository = fileURLToPath(new URL("../../..", import.meta.url));
const scratch = path.join(repository, "work", "evidence");
const relativeOutput = path.relative(scratch, root);
if (relativeOutput.startsWith("..") || path.isAbsolute(relativeOutput)) {
  throw new Error(
    "journey.out must resolve under ignored work/evidence; promote reviewed current files separately",
  );
}
const shots = captureShotsDirectory(journeyPath);
const base = process.env.VITE_BASE ?? "/OpenSesame/";
// `EVIDENCE_DIST` captures another build — the base, built in its own worktree.
const dist =
  process.env.EVIDENCE_DIST ??
  fileURLToPath(new URL("../dist", import.meta.url));

/**
 * `remote` maps an external URL to a repository-relative file served in its
 * place, only for a file this branch adds that the real host lacks until it
 * lands. The README must say so.
 */
const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const remote = Object.fromEntries(
  Object.entries(journey.remote ?? {}).map(([url, file]) => [
    url,
    path.join(repoRoot, file),
  ]),
);

// `EVIDENCE_ORIGIN` or a `"stack": "push"` journey: see `lib/capture-harness`.
const stack = await openHarness({ journey, mode, dist, base, shots });
const { harness, origin } = stack;

/** `tap()` needs a touch context; a desktop capture has a mouse instead. */
async function press(locator) {
  const touch = await locator.page().evaluate(() => "ontouchstart" in window);
  if (touch) await locator.tap();
  else await locator.click();
}

/** Open a Settings page by name, the way a journey's own steps would. */
async function openSettings(page, name) {
  await STEPS.tab(page, "settings");
  await STEPS.open(page, name);
}

/** The steps a journey may take, named after what a person does, not the DOM. */
const STEPS = {
  /**
   * Seal a PIN vault on this device: the operator's own installation,
   * where Settings shows what a guest never sees (Allow guests, the
   * instance policy).
   */
  async seal(page) {
    await sealLocalOnly(page);
    await page.waitForTimeout(1400);
  },
  async guest(page) {
    await press(doorGuest(page));
    await page.waitForTimeout(1400);
  },
  ...tabStep({ press, visit: (page, route) => STEPS.visit(page, route) }),
  ...switchSteps({ press }),
  async press(page, name) {
    const target = page
      .getByRole("button", { name: new RegExp(name, "i") })
      .first();
    if (await target.count()) {
      await press(target);
      await page.waitForTimeout(1000);
      return;
    }
    const tab = page.getByRole("tab", { name: new RegExp(name, "i") }).first();
    if (await tab.count()) {
      await press(tab);
      await page.waitForTimeout(1000);
      return;
    }
    throw new Error(
      `capture-evidence press("${name}"): no button or tab matched — refusing a silent miss`,
    );
  },
  /**
   * Optional means "skip when it is not there to press" — which includes a
   * control that is present but disabled. A base build that has not grown
   * the key yet, and a branch that correctly withholds it from a guest,
   * are both legitimate, and neither should hang the capture.
   */
  async pressOptional(page, name) {
    const target = page
      .getByRole("button", { name: new RegExp(name, "i") })
      .first();
    if ((await target.count()) && (await target.isEnabled())) {
      await press(target);
      await page.waitForTimeout(1000);
      return;
    }
    const tab = page.getByRole("tab", { name: new RegExp(name, "i") }).first();
    if (await tab.count()) {
      await press(tab);
      await page.waitForTimeout(1000);
    }
  },
  async open(page, name) {
    const link = page.getByRole("link", { name, exact: true }).first();
    if (await link.count()) {
      await press(link);
      await page.waitForTimeout(1100);
    }
  },
  /**
   * Opens a rail branch so its panels are visible. The rail is a tree: a
   * branch row carries `aria-expanded`, and the caret is what opens it. A
   * branch this build does not have is a failure, not a quieter picture.
   */
  async expand(page, label) {
    const row = page
      .locator(".railtree__row[aria-expanded]")
      .filter({ hasText: label })
      .first();
    if ((await row.count()) === 0)
      throw new Error(
        `capture-evidence expand("${label}"): no rail branch matched — refusing a silent miss`,
      );
    if ((await row.getAttribute("aria-expanded")) !== "true") {
      await row.locator(".railtree__caret").click({ force: true });
      await page.waitForTimeout(800);
    }
  },
  ...extraSteps({ press }),
  ...holdSteps(),
  ...tapStep({ press }),
  ...fieldSteps({ press }),
  ...readSteps(),
  ...metricsSteps(),
  ...vaultSteps({ press, visit: (page, route) => STEPS.visit(page, route) }),
  ...inboxSteps({ origin, base }),
  ...liveSteps({ harness }),
  ...livePolicySteps({ press, openSettings }),
  ...liveJoinSteps({ harness }),
  ...pushSteps({ harness, press }),
  /**
   * Flip a named switch (`role="switch"`) when this build has it. A base
   * build that has no such switch is a legitimate difference, not a miss.
   */
  async switchOptional(page, name) {
    const target = page.getByRole("switch", { name, exact: true }).first();
    if ((await target.count()) && (await target.isEnabled())) {
      await press(target);
      await page.waitForTimeout(1000);
    }
  },
  /**
   * Tick a labelled checkbox when this build has it — an acknowledgement a
   * person gives before a commit key enables. Absent in a base build is a
   * legitimate difference, not a miss.
   */
  async checkOptional(page, name) {
    const box = page.getByRole("checkbox", { name, exact: true }).first();
    if ((await box.count()) && (await box.isEnabled())) {
      await press(box);
      await page.waitForTimeout(400);
    }
  },
  /** `scrollTo`, for a heading only one of the two builds has. */
  async scrollToOptional(page, name) {
    const heading = page
      .getByRole("heading", { name: new RegExp(name, "i") })
      .first();
    if (!(await heading.count())) return;
    await heading.evaluate((node) => {
      node.scrollIntoView({ block: "start", behavior: "instant" });
    });
    await page.waitForTimeout(600);
  },
  ...capabilitySteps({ press, openSettings }),
  ...scopedSteps({ press }),
  /** A new section loads with the app root, so a chosen one needs a reload. */
  async reload(page) {
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForTimeout(5200);
    await STEPS.guest(page);
  },
  /** Follow a link to a path in the app, the way a shared deep link lands. */
  async visit(page, route) {
    await page.evaluate((href) => {
      history.pushState(null, "", href);
      dispatchEvent(new PopStateEvent("popstate"));
    }, `${base}${route}`);
    await page.waitForTimeout(1200);
  },
  /** Print each match's box, so a sheet's numbers come from the browser. */
  async measure(page, selector) {
    const boxes = await page.locator(selector).evaluateAll((nodes) =>
      nodes.map((node) => {
        const box = node.getBoundingClientRect();
        return `${Math.round(box.width)}x${Math.round(box.height)} @${Math.round(box.left)},${Math.round(box.top)}`;
      }),
    );
    console.log(`  measure ${selector}: ${boxes.join(" | ") || "none"}`);
  },
  /**
   * Arrive at an address under the base, the way a person opens a link —
   * an invite's fragment included. A cold load: a fragment-only change is a
   * same-document navigation, which `visit` is for.
   */
  async arrive(page, address) {
    await page.goto("about:blank");
    await page.goto(`${origin}${base}${address}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(5200);
  },
  /** Print the address bar, so a sheet can show what a link left in it. */
  async address(page) {
    console.log(`  address: ${page.url()}`);
  },
  async escape(page) {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);
  },
  /**
   * Type into a labelled field, the way a person pastes a definition. The
   * step carries either `text`, written as it is, or `json`, a value written
   * as the JSON it describes.
   */
  async fill(page, { label, text, json }) {
    const field = page.getByLabel(label, { exact: true }).first();
    if (!(await field.count()))
      throw new Error(
        `capture-evidence fill("${label}"): no field matched — refusing a silent miss`,
      );
    await field.fill(json === undefined ? text : JSON.stringify(json));
    await page.waitForTimeout(300);
  },
  /**
   * Print what the matched elements say, one line each. A sheet's
   * measurement is then read from the browser, not written from memory.
   */
  async report(page, selector) {
    const texts = await page.locator(selector).allInnerTexts();
    console.log(`  report ${selector}:`);
    for (const text of texts)
      console.log(`    ${text.replaceAll(/\s+/g, " ")}`);
  },
  /**
   * Bring a named heading to the top of the viewport. A panel below the
   * fold is still a screen someone looks at, and a full-page screenshot
   * would shrink the thing being evidenced until nobody could read it.
   */
  async scrollTo(page, name) {
    const heading = page
      .getByRole("heading", { name: new RegExp(name, "i") })
      .first();
    if (!(await heading.count()))
      throw new Error(
        `capture-evidence scrollTo("${name}"): no heading matched — refusing a silent miss`,
      );
    await heading.evaluate((node) => {
      node.scrollIntoView({ block: "start", behavior: "instant" });
    });
    await page.waitForTimeout(600);
  },
};

async function capture(browser, into) {
  fs.mkdirSync(into, { recursive: true });
  for (const screen of journey.screens) {
    // A desktop pair needs a mouse: `phoneContext` forces `hasTouch`, and a
    // width-and-pointer rule would then show the phone arrangement at 1280.
    const { page, context } = await harness.newPage(browser, {
      device: screen.desktop
        ? { viewport: { width: screen.width, height: screen.height } }
        : phoneContext({ width: screen.width, height: screen.height }),
      remote,
      screen,
    });
    await prepareScreen(context, { origin, base, screen });
    await stubJourneyIdentity(page, journey, journeyPath, origin);
    await stubJourneyDaemon(page, screen, journey, origin);
    await stubJourneyBridge(page, screen);
    // A fixed start time, so both builds' timestamps read the same.
    if (journey.clock)
      await page.clock.install({ time: new Date(journey.clock) });
    await page.goto(`${origin}${base}`, { waitUntil: "networkidle" });
    await harness.settleFirstLoad?.(page);
    // The wordmark reels settle in 2.31-4.62s (DESIGN.md). Both captures wait
    // them out, or the pair differs in ciphertext that means nothing.
    await page.waitForTimeout(5200);
    for (const { only, ...step } of screen.steps) {
      // A step for one side of the pair: a key the base has and the branch
      // removed, or a verb only the branch understands.
      if (only !== undefined && only !== (current ? "after" : label)) continue;
      if (step.shot) {
        await page.waitForTimeout(400);
        await viewOf(page).screenshot({
          path: path.join(into, `${step.shot}.png`),
        });
        console.log(`  ${path.basename(into)}/${step.shot}`);
        continue;
      }
      const [verb, argument] = Object.entries(step)[0];
      await STEPS[verb](page, argument);
    }
    await context.close();
  }
}

const browser = await harness.launch();
try {
  if (mode === "capture") {
    const into = current ? path.join(root, "current") : path.join(shots, label);
    if (fs.existsSync(into)) fs.rmSync(into, { recursive: true });
    await capture(browser, into);
    console.log(
      `Review captures: ${into} (unapproved; never stage raw comparisons)`,
    );
  } else {
    fs.mkdirSync(root, { recursive: true });
    const dirs = {
      before: path.join(shots, "before"),
      after: path.join(shots, "after"),
    };
    for (const side of ["before", "after"]) {
      if (!fs.existsSync(dirs[side])) {
        console.error(
          `missing ${side} captures at ${dirs[side]} — run the capture step first`,
        );
        process.exit(1);
      }
    }
    for (const sheet of journey.sheets) {
      const file = await composeSheet(browser, sheet, dirs, root);
      console.log(`  ${path.relative(process.cwd(), file)}`);
    }
  }
} finally {
  await browser.close();
  await stack.close();
}
