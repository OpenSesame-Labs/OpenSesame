/**
 * A vault with something in it, made the way a person makes one.
 *
 * Most tutorials are walked on an empty vault. The ones that point at an item's
 * own controls (favorite, edit, copy, trash, share) or at a filter a vault
 * grows once it holds an account are offered only where a vault holds an item, and
 * their steps point at nothing without one. So the walk makes a second pass:
 * it adds an item through the editor, trashes a second, and walks whatever the
 * library now offers that it did not before. Nothing is injected: the items
 * arrive through the same editor and the same Move to trash key a person uses.
 *
 * The installed item types determine whether the seed can create an account
 * or uses a secret instead (ADR 0153, ADR 0165).
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { listedTypes } from "./editor-type.mjs";
import {
  readStep,
  resetToVault,
  startTutorial,
  stepChecks,
  tutorialDialog,
  unlockIfLocked,
} from "./tutorial-walk.mjs";

/** Opens an in-app path the way the router hears the back button. */
async function openPath(page, path) {
  await page.evaluate((next) => {
    window.history.pushState({}, "", next);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, path);
}

/**
 * Whether this installation lists account on the new-item type picker.
 * The picker is the bare `/vault/new` editor; a named route shows one type
 * and, when that type is not installed, no picker at all.
 */
async function offersAccount(page, base) {
  await openPath(page, `${base}vault/new`);
  await page
    .getByLabel("Name", { exact: true })
    .first()
    .waitFor({ timeout: 15000 });
  const type = page.getByLabel("Type", { exact: true });
  if ((await type.count()) === 0) return false;
  return (await listedTypes(page)).includes("account");
}

/** Adds one item through the editor and lands on its pane. */
async function addItem(page, base, kind, fields) {
  await openPath(page, `${base}vault/new/${kind}`);
  const name = page.getByLabel("Name", { exact: true }).first();
  await name.waitFor({ timeout: 15000 });
  // The editor applies its new draft after the route transition.
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
  await name.fill(fields.name);
  if (kind === "account") {
    await page
      .getByLabel("Username / ID", { exact: true })
      .fill(fields.username);
    await page.getByLabel("Password", { exact: true }).fill(fields.password);
  } else {
    await page.getByLabel("Secret value", { exact: true }).fill(fields.value);
  }
  await page.getByRole("button", { name: "Save item" }).first().click();
  await page
    .getByRole("heading", { level: 1, name: fields.name })
    .waitFor({ timeout: 15000 });
}

/**
 * One live item and one item in the trash, so item tours have a pane to
 * open and the trash tour has a row to point its keys at. The live item
 * holds a value, so Share once is drawn for the share tour.
 */
export async function seedVault(page, base) {
  const kind = (await offersAccount(page, base)) ? "account" : "secret";
  await addItem(page, base, kind, {
    name: "Tutorial login",
    username: "walker",
    password: "correct-horse-battery-staple-9",
    value: "correct-horse-battery-staple-9",
  });
  const trashName = "Tutorial trash";
  await addItem(page, base, kind, {
    name: trashName,
    username: "walker",
    password: "another-long-password-1234",
    value: "another-long-password-1234",
  });
  await page
    .getByRole("button", { name: "Move to trash", exact: true })
    .click();
  await page.getByRole("button", { name: "Really move to trash?" }).click();
  await openPath(page, `${base}vault?f=trash`);
  await page.getByRole("treeitem", { name: new RegExp(trashName) }).waitFor({
    timeout: 15000,
  });
}

/*
 * A connection, made the way a person makes one: the connector tutorials,
 * walked by making the person's moves (`connections-goals.ts`, ADR 0163 §5).
 *
 * A tour that says it connects a provider holds Next until the person has
 * chosen one and the connection is made, so Next alone cannot walk it. This
 * pass does what a person does: it chooses a provider from the list the tour
 * points at, checks that the provider's page and its commit are lit, and
 * presses Next past the form. Where the provider is BYO AI it fills the form
 * and connects for real, its endpoint answered at the network edge, and the
 * tour must then reach the page's own confirmation and its closing card. Any
 * other provider (and BYO AI once it is connected) would need its real
 * service, so there the pass ends the tour once the commit it is waiting on is
 * lit and held.
 */
/** The goals `connections-catalog.ts` holds Next on, read from the source so the two cannot drift. */
export const CONNECTOR_WALK_GOALS = (() => {
  const source = readFileSync(
    fileURLToPath(
      new URL(
        "../../../../packages/app-core/src/tutorial/registry/connections-catalog.ts",
        import.meta.url,
      ),
    ),
    "utf8",
  );
  const block = /CONNECTOR_WALK_GOALS\b[^=]*= new Set\(\[([^\]]*)\]/u.exec(
    source,
  )?.[1];
  if (!block) throw new Error("CONNECTOR_WALK_GOALS not found");
  return new Set([...block.matchAll(/"([^"]+)"/gu)].map((match) => match[1]));
})();

/** Pages that describe a provider and draw no form to walk. */
const NO_FORM = ["password-store", "apple-wallet", "samsung-wallet", "foks"];
const MODEL_ORIGIN = "https://models.example";

/** Answers BYO AI's verify request as a model would, so the save is real. */
async function answerModel(page) {
  await page.route(`${MODEL_ORIGIN}/**`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "*",
      },
      body: JSON.stringify({
        id: "tutorial",
        object: "chat.completion",
        created: 1,
        model: "tutorial-model",
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: "ok" },
            finish_reason: "stop",
          },
        ],
      }),
    }),
  );
}

/** The tile a person would choose from the list the step lights. */
async function chooseProvider(page, target, connected) {
  // The step lights the list's head; the tiles are under it.
  const list = target.startsWith("integration.")
    ? page.locator(`section:has([data-guide-targets~="${target}"])`).last()
    : page.locator('[data-guide-targets~="connections.catalog"]').first();
  const byo = list.locator('a[href$="/byo-ai"]').first();
  if (!connected.has("byo-ai") && (await byo.count())) {
    await byo.click();
    return "byo-ai";
  }
  const links = list.locator("a[href]");
  for (let index = 0; index < (await links.count()); index += 1) {
    const link = links.nth(index);
    const href = (await link.getAttribute("href")) ?? "";
    const id = href.split("/").pop() ?? "";
    if (
      !href.includes("/connections/") ||
      NO_FORM.includes(id) ||
      connected.has(id)
    )
      continue;
    await link.click();
    return id;
  }
  return null;
}

async function fillByoAi(page) {
  await page.getByLabel("API base URL").fill(`${MODEL_ORIGIN}/v1`);
  await page.getByLabel("Model ID").fill("tutorial-model");
  await page.getByLabel("API key", { exact: true }).fill("tutorial-key");
}

async function nextIsHeld(page) {
  return (
    (await page.locator(".coach__btn--go").getAttribute("aria-disabled")) ===
    "true"
  );
}

async function exitTour(page) {
  await page.getByRole("button", { name: "Exit tutorial" }).click();
  await tutorialDialog(page)
    .waitFor({ state: "detached", timeout: 5000 })
    .catch(() => {});
}

/** A step the walk only reads, then answers with Next. */
async function passStep(page, info, { label, provider, check }) {
  if (info.target === "connections.connect.complete")
    check(
      (await page
        .locator('[data-guide-targets~="connections.connect.complete"]:visible')
        .count()) > 0,
      `${label}: the confirmation is on screen`,
    );
  if (info.target === "connections.page" && provider === "byo-ai")
    await fillByoAi(page);
  await page.locator(".coach__btn--go").click();
}

/** One connector tutorial, from the library to its close or its held commit. */
async function walkConnector(page, entry, { check, phone, connected }) {
  const id = entry.id;
  await startTutorial(page, id);
  let provider = null;
  for (let guard = 0; guard < 16; guard += 1) {
    const info = await readStep(page);
    if (!info) {
      check(false, `${id}: the tutorial ended without a closing card`);
      return;
    }
    const label = `${id} · ${info.kind} ${info.counter || ""}`.trim();
    for (const [ok, what] of stepChecks(info, { phone }))
      check(ok, `${label}: ${what}`);
    if (info.kind === "close") {
      check(provider === "byo-ai", `${id}: closes only after connecting`);
      await page.getByRole("button", { name: "Done" }).click();
      return;
    }
    const choosing =
      info.action &&
      (info.target === "connections.provider-picker" ||
        info.target?.startsWith("integration."));
    if (choosing) {
      check(await nextIsHeld(page), `${label}: Next waits for a provider`);
      provider = await chooseProvider(page, info.target, connected);
      check(provider !== null, `${label}: the list offers a provider`);
      if (provider === null) return exitTour(page);
    } else if (info.target === "connections.connect.commit") {
      check(await nextIsHeld(page), `${label}: Next waits for the connection`);
      if (provider !== "byo-ai") {
        check(true, `${id}: ${provider}'s commit is lit and held`);
        return exitTour(page);
      }
      await page
        .locator('[data-guide-targets~="connections.connect.commit"]:visible')
        .first()
        .click();
      connected.add(provider);
    } else {
      await passStep(page, info, { label, provider, check });
    }
    await page
      .waitForFunction(
        (step) =>
          document.querySelector(".coach")?.getAttribute("data-coach-step") !==
          String(step),
        info.step,
        { timeout: 20000 },
      )
      .catch(() => {});
  }
  check(false, `${id}: never reached its closing card`);
}

/** Every connector tutorial the library lists, each from a fresh vault screen. */
export async function walkConnectorTutorials(
  page,
  entries,
  { check, phone, base, setWhere, width },
) {
  await answerModel(page);
  // A provider connected once is connected for the rest of the pass; the
  // tours after it choose another, so each one has a connection to make.
  const connected = new Set();
  for (const entry of entries) {
    if (!CONNECTOR_WALK_GOALS.has(entry.id)) continue;
    setWhere(`${width}px ${entry.id}`);
    await resetToVault(page, base);
    await unlockIfLocked(page);
    await walkConnector(page, entry, { check, phone, connected });
  }
}

/**
 * The connector tours on a vault of their own: a connection made there would
 * offer tours (revoke, repair) the shell pass is not set up to walk.
 */
export async function walkConnectors(entries, options) {
  if (!entries.some((entry) => CONNECTOR_WALK_GOALS.has(entry.id))) return;
  const { width, sealedShell, guarded, timings } = options;
  const began = Date.now();
  const isolated = await sealedShell(width);
  try {
    await guarded(isolated.page, "connectors", () =>
      walkConnectorTutorials(isolated.page, entries, options),
    );
  } finally {
    await isolated.context.close();
  }
  timings.push({ id: `${width}px connectors`, ms: Date.now() - began });
}
