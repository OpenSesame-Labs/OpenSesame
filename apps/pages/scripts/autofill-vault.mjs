// Pages half of the ignored pages_extension_roundtrip test. The Rust
// launcher reads the synthetic manifest from stdout, never from a file.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import path from "node:path";
import { storeManifestFile } from "@opensesame/app-core/sections/vault/import/store-manifest.js";
import { readTestVault } from "./lib/existing-secret-contract.mjs";
import { createHarness } from "./lib/static-origin-harness.mjs";

// Synthetic records. The login uses the RFC 6238 test seed.
const digest = (value) => createHash("sha256").update(value).digest("hex");
const existingPassword = "Existing-fixture-6Z!";
const standalonePassword = "Standalone-fixture-8X!";
const card = {
  cardholder: "Casey Example",
  expMonth: "09",
  expYear: "2032",
  code: "123",
};
const number = "4111111111111111";
const record = (path, secret, meta) => ({
  path,
  secret,
  trailer: JSON.stringify(meta),
});
const passwordMethod = {
  id: "pw",
  type: "password",
  secret: "",
  pepper: false,
  generator: { id: "manual" },
  changedAt: "2025-01-01T00:00:00Z",
};
const imported = [
  record("Existing", existingPassword, {
    v: 2,
    kind: "account",
    username: "existing",
    values: {
      methods: [
        passwordMethod,
        {
          id: "otp",
          type: "authenticator",
          secret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
        },
      ],
    },
  }),
  record("Payment", number, { v: 2, kind: "card", values: card }),
  record("Standalone", standalonePassword, {
    v: 2,
    kind: "credential",
    values: { method: { ...passwordMethod, id: "standalone" } },
  }),
  record("Authenticator", "", {
    v: 2,
    kind: "credential",
    values: {
      method: { id: "otp2", type: "authenticator", secret: "JBSWY3DPEHPK3PXP" },
    },
  }),
  record("Private note", "not a login", { v: 2, kind: "note" }),
];

async function createAccounts(page, field, button) {
  const generated = {};
  for (const name of ["Fresh", "Scoped"]) {
    await page.getByRole("link", { name: "New item", exact: true }).click();
    const address = field("Address 1");
    await address.waitFor();
    assert.ok(await address.evaluate((el) => el === document.activeElement));
    assert.equal(await address.getAttribute("placeholder"), "All domains");
    assert.equal(await field("Match rule 1").inputValue(), "wildcard");
    if (name === "Scoped") await page.keyboard.type("*.shop.test");
    await field("Name").fill(name);
    await field("Username / ID").fill(name.toLowerCase());
    if (name === "Scoped") {
      await button("Password options").click();
      await field("Type part of the password yourself").uncheck();
    }
    const shown = await field("Password").inputValue();
    assert.ok(shown.length > 8);
    generated[name] = digest(shown);
    await button("Save item").click();
    await address.waitFor({ state: "hidden" });
  }
  return generated;
}
async function pages() {
  const origin = "https://opensesame-labs.github.io";
  const base = "/OpenSesame/";
  const harness = createHarness({
    dist: path.resolve("apps/pages/dist"),
    origin,
    base,
  });
  const browser = await harness.launch();
  try {
    const { page } = await harness.newPage(browser);
    page.setDefaultTimeout(10000);
    const button = (name) => page.getByRole("button", { name, exact: true });
    const field = (name) => page.getByLabel(name, { exact: true });
    await page.goto(origin + base);
    await button("Try it without saving").click();
    await field("Choose a file to import")
      .first()
      .setInputFiles({
        name: "manifest.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(imported)),
      });
    await button("Merge 5 entries").click();
    await button("Done").click();
    await page.locator(".vtree__name", { hasText: "Existing" }).click();
    await page.getByText("All domains", { exact: true }).first().waitFor();
    const generated = await createAccounts(page, field, button);
    // The guest UI offers encrypted backup only. Read its actual saved snapshot
    // and pass it through the same manifest formatter as the store bridge.
    const snapshot = await readTestVault(page, base);
    const accounts = snapshot.items.filter((i) => i.kind === "account");
    assert.equal(accounts.length, 3);
    const sites = (name) =>
      accounts.find((i) => i.name === name).uris.map((u) => u.uri);
    assert.deepEqual(sites("Existing"), []);
    assert.deepEqual(sites("Fresh"), ["*"]);
    assert.deepEqual(sites("Scoped"), ["*.shop.test"]);
    const { text } = storeManifestFile(snapshot.items, snapshot.folders);
    const manifest = JSON.parse(text);
    assert.ok(
      manifest.find((e) => e.path === "Existing")?.secret === existingPassword,
      "existing password must round-trip",
    );
    assert.deepEqual(
      manifest.map((e) => e.path).sort(),
      [...imported.map((e) => e.path), "Fresh", "Scoped"].sort(),
    );
    process.stdout.write(`${JSON.stringify(generated)}\n${text}`);
  } finally {
    await browser.close();
  }
}

await pages();
