// Exercise the published editor UI with synthetic records in a temporary local vault only.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { addCapability } from "./lib/capability-walk-contract.mjs";
import { chooseType, listedTypes } from "./lib/editor-type.mjs";
import {
  checkExisting,
  checkReload,
  checkUnscopedRecords,
  createLocalVault,
} from "./lib/existing-secret-contract.mjs";
import { openSettingsCategory } from "./lib/pages-journey.mjs";
import { createHarness } from "./lib/static-origin-harness.mjs";
import { expectInTray } from "./lib/tray-contract.mjs";

const dir = new URL(
  "../../../marketplace/item-types/builtin/",
  import.meta.url,
);
const definitions = new Map(
  readdirSync(dir)
    .filter((file) => file.endsWith(".json"))
    .map((file) => {
      const { metadata, spec } = JSON.parse(
        readFileSync(new URL(file, dir), "utf8"),
      );
      return [metadata.id, spec];
    }),
);
const primary = {
  account: '[aria-label="Address 1"]',
  address: '[id="postal.street1"]',
  "api-credential": "#service",
  "api-key": '[id$="-key"]',
  authenticator: '[id$="-seed"]',
  "bank-account": "#bank",
  card: "#number",
  certificate: "#cert-cn",
  contact: '[id="fullName.first"]',
  "crypto-wallet": "#walletName",
  database: "#password",
  "drivers-license": "#issuingCountry",
  environment: '[id$="-environment"]',
  file: 'button[aria-label="Choose file"]',
  "health-insurance": "#insurer",
  "identity-document": "#documentKind",
  membership: "#organisation",
  note: "#notes",
  "oauth-client": '[id$="-client"]',
  passkey: "#rpid",
  passport: "#issuingCountry",
  password: '[id$="-password"]',
  secret: "#secret-value",
  server: '[id="endpoint.host"]',
  "software-license": "#product",
  "ssh-key": "#passphrase",
  token: '[id$="-token"]',
  wifi: "#ssid",
};
const invalid = {
  account: [
    '[aria-label="Address 1"]',
    "bad domain!",
    "*.example.test",
    "invalid",
  ],
  "api-key": ['[id$="-header"]', "bad header", "X-Api-Key", "header"],
  authenticator: [
    primary.authenticator,
    "!",
    "JBSWY3DPEHPK3PXP",
    "authenticator",
  ],
  card: ["#exp", "13", "09", "month"],
  certificate: ["#cert-ttl", "-5", "24", "positive"],
  "oauth-client": [
    '[id$="-url"]',
    "file:///bad",
    "https://example.test/token",
    "token URL",
  ],
  passkey: ["#rpid", "https://bad.test", "example.test", "domain"],
  token: ['[id$="-expires"]', "2030-02-31", "2032-01-01T00:00:00Z", "expiry"],
};
async function checkDefaults(form, kind, spec, first) {
  const label = await form.getByLabel("Name", { exact: true }).inputValue();
  assert.equal(label, "", `${kind} blank name`);
  assert.equal(
    await form.getByLabel("Type", { exact: true }).inputValue(),
    spec.extension,
  );
  // Return only shape checks for generated values. Keep their contents out of logs.
  const defaults = await form
    .locator("input,textarea,select")
    .evaluateAll((nodes) =>
      nodes
        .filter((el) => !el.closest(".editor__titlerow"))
        .map((el) => {
          const { value, id } = el;
          if (id === "pin")
            return /^\d{6}$/.test(value) && el.type === "password";
          if (["username", "pk-user"].includes(id)) return value === "";
          if (
            [
              "password",
              "secret-value",
              "passphrase",
              "adminPassword",
            ].includes(id) ||
            id.endsWith("-password")
          )
            return value.length === 20 && el.type === "password";
          if (id === "authenticator") return value === "platform";
          if (id === "cert-ttl") return value === "24";
          if (id.endsWith("-header")) return value === "X-Api-Key";
          if (el.ariaLabel === "Match rule 1") return value === "wildcard";
          return value === "";
        }),
    );
  assert.ok(
    defaults.length > 0 && defaults.every(Boolean),
    `${kind} initial values`,
  );
  if (kind === "account")
    assert.equal(await first.getAttribute("placeholder"), "All domains");
  if (["secret", "password", "ssh-key", "database"].includes(kind)) {
    assert.ok(
      await first.evaluate(
        (el) => el.selectionStart === 0 && el.selectionEnd === el.value.length,
      ),
      `${kind} replaceable default`,
    );
  }
  if (kind === "account" || kind === "password") {
    const options = form.getByRole("button", { name: "Password options" });
    await options.click();
    assert.ok(
      await form.getByLabel("Type part of the password yourself").isChecked(),
    );
    await options.click();
  }
}

const origin = "https://opensesame-labs.github.io";
const base = "/OpenSesame/";
const harness = createHarness({
  dist: fileURLToPath(new URL("../dist/", import.meta.url)),
  origin,
  base,
});
const browser = await harness.launch();
try {
  const { page } = await harness.newPage(browser);
  page.setDefaultTimeout(15000);
  const form = page.locator("form.editor");
  const button = (name) => page.getByRole("button", { name, exact: true });
  const create = page.getByRole("link", { name: "New item", exact: true });
  const name = form.getByLabel("Name", { exact: true });
  await page.goto(origin + base);
  await createLocalVault(page);
  await create.waitFor();
  for (const title of [
    "Derived item types",
    "Passkey records",
    "Environments",
    "Certificate records",
  ]) {
    await addCapability(
      page,
      (ok, msg) => assert.ok(ok, msg),
      async () => {},
      title,
    );
    await page.locator(".railtree__row", { hasText: "vault/" }).first().click();
    await create.waitFor();
  }
  await openSettingsCategory(page, "Item types");
  await page.locator(".pack-group").first().waitFor();
  for (const row of await page.locator(".pack-group [role=switch]").all()) {
    if ((await row.getAttribute("aria-checked")) === "false") await row.click();
  }
  await page
    .locator(".pack-group [aria-busy=true]")
    .first()
    .waitFor({ state: "hidden" });
  await page.locator(".railtree__row", { hasText: "vault/" }).first().click();
  await create.waitFor();
  await checkUnscopedRecords(page, base);
  await create.click();
  const kinds = await listedTypes(page);
  assert.deepEqual(
    [...kinds].sort(),
    [...definitions.keys()].filter((k) => k !== "drop").sort(),
  );
  for (const k of kinds) {
    console.log("checking", k);
    const spec = definitions.get(k);
    if (!(await form.count())) await create.click();
    await chooseType(page, k);
    const first = form.locator(primary[k]);
    await first.waitFor();
    assert.ok(
      await first.evaluate((n) => n === document.activeElement),
      `${k} focus`,
    );
    await checkDefaults(form, k, spec, first);
    const save = button(
      k === "certificate" ? "Create certificate" : "Save item",
    );
    const reject = async (msg) => {
      await save.click();
      await expectInTray(page, msg);
      assert.ok(await form.isVisible());
    };
    const title = `Example ${k}`;
    await name.fill(title);
    const required = spec.sections
      .flatMap((s) => s.fields)
      .filter((f) => f.required);
    if (k === "passkey") await reject("relying party");
    if (required.length && k !== "passkey") {
      await reject(k === "certificate" ? "common name" : "Fill in");
      if (k === "file") {
        await form.locator("#bytes").setInputFiles({
          name: "example.txt",
          mimeType: "text/plain",
          buffer: Buffer.from("example"),
        });
        await form.getByText("example.txt", { exact: true }).waitFor();
      } else if (required[0].type === "country") {
        await first.selectOption("US");
      } else {
        await first.fill(
          k === "certificate"
            ? "example.test"
            : k === "server"
              ? "host.test"
              : "Example",
        );
      }
    }
    if (k === "environment")
      await form.locator('[id$="-schema"]').fill("API_KEY=");
    if (k === "server") {
      const port = form.locator('[id="endpoint.port"]');
      await port.fill("99999");
      await reject("65535");
      await first.clear();
      await reject("Enter a host");
      await first.fill("host.test");
      await port.fill("443");
    }
    if (invalid[k]) {
      const [selector, bad, good, msg] = invalid[k];
      const field = form.locator(selector);
      await field.fill(bad);
      await reject(msg);
      await field.fill(good);
    }
    if (k === "card") {
      await first.fill("4111111111111111");
      await form.locator("#cardholder").fill("Casey Example");
      await form.getByLabel("Expiry year").fill("2032");
      await form.locator("#cvc").fill("123");
    }
    if (k === "api-key")
      await form.locator('[id$="-header"]').fill("X-Custom-Key");
    if (k === "passkey")
      await form.locator("#authenticator").selectOption("cross-platform");
    if (k === "account") await form.locator("#username").fill("custom-user");
    if (k === "password") {
      await button("Password options").click();
      await form.getByLabel("Type part of the password yourself").uncheck();
    }
    await button("Add custom field").click();
    await form.getByLabel("Field name").fill("Fixture");
    await form.getByLabel("Field value").fill(crypto.randomUUID());
    await button("Conceal this field").click();
    if (
      k === "token" ||
      k === "api-key" ||
      k === "oauth-client" ||
      k === "note"
    )
      await first.fill("example");
    await save.click();
    await form.waitFor({ state: "hidden" });
    await page.getByRole("heading", { name: title, exact: true }).waitFor();
    if (k === "secret") {
      // Drops are shares of stored values. Exercise the choices without
      // creating a link or sending the fixture anywhere.
      await button("Share").click();
      await page
        .getByRole("menuitem", { name: "Temporary drop", exact: true })
        .click();
      const choices = page.locator(".share-ttl");
      await choices.waitFor();
      assert.deepEqual(await choices.getByRole("button").allTextContents(), [
        "10 minutes",
        "1 hour",
        "1 day",
      ]);
      assert.ok(
        await button("1 hour").evaluate(
          (el) =>
            el === document.activeElement &&
            el.getAttribute("aria-pressed") === "true",
        ),
      );
      await button("1 day").click();
      assert.deepEqual(
        await choices.locator('[aria-pressed="true"]').allTextContents(),
        ["1 day"],
      );
      await button("Cancel").click();
      await choices.waitFor({ state: "hidden" });
      console.log("PASS drop choices and cancellation");
    }
    const editCheck =
      k === "server"
        ? ['[id="endpoint.port"]', "99999", "443", "65535"]
        : k === "certificate"
          ? undefined
          : invalid[k];
    await checkExisting(page, base, title, { editCheck });
    console.log("PASS", k);
  }
  await checkReload(page, base);
  await page.locator(".vtree__name", { hasText: "Example file" }).click();
  // Exercise the download fallback without opening a native file picker.
  await page.evaluate(() =>
    Reflect.deleteProperty(window, "showSaveFilePicker"),
  );
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    button("Download file").click(),
  ]);
  assert.equal(download.suggestedFilename(), "example.txt");
  assert.ok(readFileSync(await download.path(), "utf8") === "example");
  console.log("PASS attachment contents after reload");
} finally {
  await browser.close();
}
