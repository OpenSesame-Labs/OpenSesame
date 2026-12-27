// Native Chrome only. No modelContext polyfill or injected application state.
import assert from "node:assert/strict";
import path from "node:path";
import { chromium } from "@playwright/test";
import { chooseInSetup } from "./lib/capability-walk-contract.mjs";
import { doorGuest } from "./lib/front-door.mjs";
import { nativeWebMcp } from "./lib/native-webmcp.mjs";
import { sealLocalOnly } from "./lib/pages-journey.mjs";
import { privateTempDir } from "./lib/private-files.mjs";
import { createHarness } from "./lib/static-origin-harness.mjs";

const origin = "https://opensesame-labs.github.io";
const base = process.env.VITE_BASE ?? "/OpenSesame/";
/** Session Wallet tools registered on vault unlock (ADR 0123 / context.ts). */
const VAULT_SESSION_WALLET_TOOLS = [
  "opensesame_wallet_allocations_read",
  "opensesame_wallet_budgets_read",
  "opensesame_wallet_lease_request",
  "opensesame_wallet_lease_request_stop",
  "opensesame_wallet_lease_status",
  "opensesame_wallet_payment_execute_approved",
  "opensesame_wallet_payment_propose",
  "opensesame_wallet_payment_status",
];
/** 4 boot tools + 12 vault/help/workflow tools + 8 Wallet session tools. */
const VAULT_UNLOCKED_TOOL_COUNT = 24;
/**
 * What this installation is asked to support before anything is measured.
 *
 * Every tool below belongs to a capability, and a capability nobody chose
 * has no tool — which is the product requirement (ADR 0130, SURFACE-05),
 * and is asserted first. These are the owners of the tools and destinations
 * this gate goes on to walk: the surface itself, the wallet, guided help,
 * the three item kinds the creation sweep visits, and the sections the
 * navigation sweep names.
 */
const CHOSEN = [
  "WebMCP tools",
  "Wallet",
  "Guided help",
  "Passkey records",
  "Derived item types",
  "Secret drops",
  "Certificate records",
  "Access authority",
  "Browser-local IAM",
  "Activity log",
  "External connectors",
  "Operator identity providers",
  "Git remote backup",
  "Cloud key services",
  "On-device model",
];
const harness = createHarness({
  dist: path.resolve(import.meta.dirname, "../dist"),
  origin,
  base,
  out: process.env.PAGES_VERIFY_OUT ?? privateTempDir("opensesame-webmcp-"),
});
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined,
  channel: process.env.PLAYWRIGHT_CHROME_CHANNEL || undefined,
  args: ["--enable-experimental-web-platform-features"],
});
try {
  const { page, context } = await harness.newPage(browser);
  const native = await nativeWebMcp(page);
  await page.goto(`${origin}${base}`);
  await doorGuest(page).waitFor();
  assert.equal(
    await page.evaluate(() =>
      document.modelContext?.registerTool.toString().includes("[native code]"),
    ),
    true,
    "Chrome must expose native WebMCP; absence is a failure, never a skipped test",
  );
  // A device that has chosen nothing exposes nothing: not a disabled tool,
  // not an advertisement, no tool at all, and the SDK behind the surface is
  // never even fetched (ADR 0130).
  await native.expectCount(0);
  assert.deepEqual(native.names(), []);

  // Now choose, the way a person does, before there is a vault to choose in.
  await chooseInSetup(page, CHOSEN);
  await native.expectCount(4);
  const boot = native.names();
  assert.deepEqual(boot, [
    "opensesame_health",
    "opensesame_navigate",
    "opensesame_status",
    "opensesame_wallet_capabilities_read",
  ]);
  const initial = await native.invoke("opensesame_status");
  assert.equal(initial.vault, "empty");
  // Setup retires the front door. The sign-in screen's no-account road is
  // the local seal; the door's Skip is not on this screen.
  await sealLocalOnly(page);
  await native.expectCount(VAULT_UNLOCKED_TOOL_COUNT);
  const vaultTools = native.names();
  for (const tool of VAULT_SESSION_WALLET_TOOLS) {
    assert.ok(vaultTools.includes(tool), `missing ${tool} after unlock`);
  }
  assert.equal((await native.invoke("opensesame_status")).vault, "unlocked");

  // Every authored navigation destination is exercised through the same CDP
  // domain that backs Application > WebMCP, not execute() imported from source.
  const destinations = (await native.invoke("opensesame_status")).destinations;
  assert.ok(destinations.length >= 23, "nested navigation must stay exposed");
  for (const destination of destinations) {
    await native.invoke("opensesame_navigate", { section: destination });
    await page.waitForURL(`${origin}${base.slice(0, -1)}${destination}`);
    const url = new URL(page.url());
    const view = url.searchParams.get("view");
    if (url.pathname.endsWith("/access") && view) {
      await page
        .locator('.record-workspace[data-section="Access"] .vtree__crumbs')
        .filter({ hasText: new RegExp(view, "i") })
        .waitFor();
    }
    if (url.pathname.endsWith("/identity") && view) {
      const later = page.getByRole("button", { name: /set up later/i });
      if (await later.isVisible()) await later.click();
      const label = view === "service-accounts" ? "Applications" : view;
      await page
        .locator('.record-workspace[data-section="Identity"] .vtree__crumbs')
        .filter({ hasText: new RegExp(label, "i") })
        .waitFor();
    }
    // CDP clears tools on frameNavigated; wait before asserting counts.
    await native.expectReady(boot, 5);
    const names = native.names();
    console.log(
      `PASS CDP navigation ${destination}: ${names.length} native tools`,
    );
  }
  for (const kind of [
    "account",
    "secret",
    "note",
    "card",
    "certificate",
    "passkey",
  ]) {
    await native.invoke("opensesame_navigate", {
      section: "/vault/new",
      itemType: kind,
    });
    await page.waitForURL(`${origin}${base}vault/new/${kind}`);
    assert.equal(
      await page.getByRole("combobox", { name: /type/i }).count(),
      0,
    );
    // A person's form opens with no invented labels (ADR 0232); a program
    // asks for them with "suggest", below.
    const named = await page.getByLabel("Name", { exact: true }).inputValue();
    assert.equal(named, "");
    if (kind === "account") {
      const password = page.getByLabel("Password", { exact: true });
      assert.equal((await password.inputValue()).length, 20);
      assert.equal(await password.getAttribute("type"), "password");
      assert.equal(
        await page.getByLabel("Username / ID", { exact: true }).inputValue(),
        "",
      );
    }
  }
  // A drop is a share of an item, not a type with a name field.
  await native.invoke("opensesame_navigate", {
    section: "/vault/new",
    itemType: "drop",
  });
  await page.waitForURL(`${origin}${base}vault/new/drop`);
  await page.getByRole("heading", { name: "Drops cannot be edited" }).waitFor();
  assert.equal(await page.getByLabel("Name", { exact: true }).count(), 0);
  await native.invoke("opensesame_navigate", { section: "/vault" });
  await page.waitForURL(`${origin}${base}vault`);
  await native.expectCount(VAULT_UNLOCKED_TOOL_COUNT);
  const labels = await native.invoke("opensesame_vault_item_write", {
    action: "suggest",
    kind: "login",
    source: "random",
  });
  assert.deepEqual(Object.keys(labels).sort(), [
    "name",
    "source",
    "status",
    "username",
  ]);
  await native.invoke("opensesame_navigate", {
    section: "/vault/new",
    itemType: "login",
    prefill: {
      name: "Link fixture",
      username: "public_alias",
      uri: "https://example.com/login",
    },
  });
  await page.waitForFunction(
    () =>
      document.querySelector('[aria-label="Name"]')?.value === "Link fixture",
  );
  assert.equal(
    await page.getByLabel("Username / ID", { exact: true }).inputValue(),
    "public_alias",
  );
  await native.refuse("opensesame_navigate", {
    section: "/vault/new",
    prefill: { password: "sentinel-never-prefill" },
  });
  await native.refuse("opensesame_navigate", {
    section: "https://attacker.invalid",
  });
  await native.refuse("opensesame_navigate", {
    section: "/vault/new",
    itemType: "not-installed",
  });
  await native.invoke("opensesame_navigate", { section: "/vault" });
  await page.waitForURL(`${origin}${base}vault`);
  await native.expectCount(VAULT_UNLOCKED_TOOL_COUNT);
  await native.refuse("opensesame_vault_item_write", {
    action: "suggest",
    kind: "login",
    password: "sentinel-never-prompt",
  });
  const item = await native.invoke("opensesame_vault_item_write", {
    kind: "login",
    name: "Browser control fixture",
  });
  await native.invoke("opensesame_vault_item_write", {
    itemId: item.id,
    name: "Renamed by Chrome",
    favorite: true,
  });
  const metadata = await native.invoke("opensesame_vault_item_read", {
    itemId: item.id,
  });
  assert.equal(metadata.name, "Renamed by Chrome");
  assert.equal(metadata.favorite, true);
  await native.invoke("opensesame_navigate", {
    section: "/vault",
    itemId: item.id,
    edit: true,
  });
  await page.waitForURL(`${origin}${base}vault/${item.id}/edit`);
  await page
    .getByRole("textbox", { name: "Name", exact: true })
    .filter({ visible: true })
    .waitFor();
  await native.invoke("opensesame_navigate", { section: "/vault" });
  await page.waitForURL(`${origin}${base}vault`);
  await native.expectCount(VAULT_UNLOCKED_TOOL_COUNT);
  await native.refuse("opensesame_vault_item_write", {
    itemId: item.id,
    password: "sentinel-not-a-real-credential",
  });
  await native.invoke("opensesame_open_reveal", { itemId: item.id });
  await page.waitForURL(`${origin}${base}vault/${item.id}`);
  await page.getByRole("heading", { name: "Renamed by Chrome" }).waitFor();
  await native.invoke("opensesame_help", {});
  await page.getByRole("heading", { name: "Support", exact: true }).waitFor();
  // The native tool count is already asserted above. The sheet does not
  // repeat it: a status paragraph there is explainer copy.
  assert.equal(await page.getByLabel("WebMCP status").count(), 0);
  await page.getByRole("button", { name: "Close", exact: true }).last().click();
  await page
    .getByRole("button", { name: /^lock( vault)?$/i })
    .first()
    .click();
  await native.expectCount(4);
  assert.deepEqual(native.names(), boot);
  await native.refuse("opensesame_vault_item_read", { itemId: item.id });
  await page.reload();
  await native.expectCount(4);
  assert.deepEqual(native.names(), boot);
  assert.notEqual((await native.invoke("opensesame_status")).vault, "unlocked");
  function isRuntimeString(value) {
    return (
      Object(value) !== value &&
      Object.prototype.toString.call(value) === "[object String]"
    );
  }
  const errors = harness.log.filter((entry) => {
    if (entry.kind === "MISSING-ASSET") return true;
    if (entry.kind !== "PAGE-ERROR") return false;
    // Chromium can still emit a pageerror for OPFS removeEntry refusals even
    // when kvDelete catches the rejection (seen under CI Chrome + WebMCP).
    const detail = isRuntimeString(entry.detail) ? entry.detail : "";
    if (
      detail.includes("removeEntry") &&
      detail.includes("modifications are not allowed")
    ) {
      return false;
    }
    return true;
  });
  assert.deepEqual(
    errors,
    [],
    `unexpected page faults: ${JSON.stringify(errors, null, 2)}`,
  );
  console.log(
    JSON.stringify({
      browser: browser.version(),
      source: "native WebMCP CDP",
      boot,
      unlocked: vaultTools,
      destinations: destinations.length,
      invocations: native.invocations(),
    }),
  );
  await context.close();
} finally {
  await browser.close();
}
