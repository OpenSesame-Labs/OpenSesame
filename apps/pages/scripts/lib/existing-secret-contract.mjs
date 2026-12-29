import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { equipPasskey, remindMeLater } from "./front-door.mjs";
import { expectInTray } from "./tray-contract.mjs";

// Read the built app's test vault after the write queue drains. Compare
// complete serialized records, including credentials held outside accounts.
// Never print a value or include one in an assertion failure.
const modules = new WeakMap();
export async function readTestVault(page, base, raw = false) {
  if (!modules.has(page))
    modules.set(
      page,
      await page.evaluate(async (base) => {
        const graph = await (
          await fetch(`${base}capability-graph.json`)
        ).json();
        const files = graph.chunks.filter((c) =>
          c.file.startsWith("assets/first-load-"),
        );
        for (const { file } of files) {
          const url = base + file;
          if ((await (await fetch(url)).text()).includes("applyManifestMerge"))
            return url;
        }
        throw Error("No vault store chunk");
      }, base),
    );
  return page.evaluate(
    async ({ url, raw }) => {
      const store = Object.values(await import(url)).find(
        (v) => v?.getSnapshot && v?.applyManifestMerge,
      );
      await store.flushPendingWrites();
      const { rawItems, items, folders } = store.getSnapshot();
      if (!raw) return { items, folders };
      return JSON.parse(
        JSON.stringify({
          items: rawItems
            .map(({ updatedAt, fieldTimes, ...item }) => item)
            .sort((a, b) => a.id.localeCompare(b.id)),
          folders,
        }),
      );
    },
    { url: modules.get(page), raw },
  );
}

function snapshot(page, base) {
  return readTestVault(page, base, true);
}

function same(actual, expected, phase) {
  assert.ok(
    isDeepStrictEqual(actual.folders, expected.folders),
    `${phase} folders`,
  );
  assert.equal(actual.items.length, expected.items.length);
  for (const [i, item] of expected.items.entries()) {
    const after = actual.items[i];
    const changed = [
      ...new Set([...Object.keys(item), ...Object.keys(after)]),
    ].filter((k) => !isDeepStrictEqual(after[k], item[k]));
    assert.deepEqual(changed, [], `${phase} ${item.kind}`);
  }
}

export async function checkExisting(
  page,
  base,
  title,
  { unscoped = false, editCheck } = {},
) {
  const form = page.locator("form.editor");
  const name = form.getByLabel("Name", { exact: true });
  const edit = page.getByRole("link", { name: "Edit", exact: true });
  const save = form.getByRole("button", { name: "Save item", exact: true });
  const before = await snapshot(page, base);
  const item = before.items.find((i) => i.name === title);
  assert.ok(item);
  let fields;
  const open = async () => {
    await edit.click();
    await name.waitFor();
    const target = unscoped
      ? form.getByLabel("Address 1", { exact: true })
      : name;
    assert.ok(
      await target.evaluate((el) => el === document.activeElement),
      `${title} edit focus`,
    );
    assert.ok((await name.inputValue()) === title);
    const current = await form
      .locator("input,textarea,select")
      .evaluateAll((nodes) =>
        nodes
          .filter((el) => el.id !== "notes")
          .map((el) => [el.type, el.value, el.checked]),
      );
    if (fields)
      assert.ok(isDeepStrictEqual(current, fields), `${title} editor values`);
    else fields = current;
    if (unscoped) {
      assert.equal(await form.locator("#username").inputValue(), "");
      assert.equal(await target.inputValue(), "");
      assert.equal(await target.getAttribute("placeholder"), "All domains");
      assert.equal(
        await form.getByLabel("Match rule 1").inputValue(),
        "wildcard",
      );
    }
  };
  await open();
  await save.click();
  await edit.waitFor();
  same(await snapshot(page, base), before, `${title} unchanged`);
  await open();
  await rejectField(page, base, form, before, editCheck);
  await name.clear();
  await save.click();
  await expectInTray(page, "Give this item a name");
  same(await snapshot(page, base), before, `${title} rejected`);
  await name.fill(title);
  if (!item.notes && item.kind !== "note")
    await form.getByRole("button", { name: "Add notes", exact: true }).click();
  const notes = form.locator("#notes");
  assert.ok(
    (await notes.inputValue()) === item.notes,
    `${title} existing notes`,
  );
  item.notes += "\nEdited locally";
  await notes.fill(item.notes);
  await save.click();
  await edit.waitFor();
  same(await snapshot(page, base), before, `${title} edited`);
  await open();
  assert.ok((await notes.inputValue()) === item.notes, `${title} reopened`);
  await page.getByRole("link", { name: "Cancel", exact: true }).click();
  await form.waitFor({ state: "hidden" });
  console.log("EDIT PASS", title);
}

export async function createLocalVault(page) {
  await equipPasskey(page);
  await page.getByRole("button", { name: "Create my vault" }).click();
  await remindMeLater(page);
  await page.locator(".vault").first().waitFor({ timeout: 30000 });
}

export async function checkReload(page, base) {
  const before = await snapshot(page, base);
  await page.reload();
  await page.getByRole("button", { name: "Unlock with passkey" }).click();
  await page.locator(".vault").waitFor({ timeout: 30000 });
  await page.getByRole("link", { name: "New item", exact: true }).waitFor();
  same(await snapshot(page, base), before, "reload");
  console.log("RELOAD PASS");
}

// Existing unscoped account and a read-only drop, imported through the UI.
export async function checkUnscopedRecords(page, base) {
  const entries = [
    {
      path: "Unscoped",
      secret: crypto.randomUUID(),
      trailer: JSON.stringify({
        v: 2,
        kind: "account",
        username: "",
        uris: [],
        uriMatches: [],
        values: {
          methods: [
            {
              id: "password",
              type: "password",
              secret: "",
              pepper: false,
              generator: { id: "manual" },
              changedAt: "2025-01-01T00:00:00Z",
            },
            { id: "otp", type: "authenticator", secret: "JBSWY3DPEHPK3PXP" },
          ],
        },
        notes: "Unscoped details",
      }),
    },
    {
      path: "Drop fixture",
      secret: "",
      trailer: JSON.stringify({
        v: 2,
        kind: "drop",
        values: {
          state: "pending",
          claimId: "claim_fixture",
          bearerToken: "synthetic",
          expiresAt: "2099-01-01T00:00:00Z",
        },
      }),
    },
  ];
  await page
    .getByLabel("Choose a file to import")
    .first()
    .setInputFiles({
      name: "manifest.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(entries)),
    });
  await page
    .getByRole("button", { name: "Merge 2 entries", exact: true })
    .click();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  const before = await snapshot(page, base);
  assert.ok(
    before.items.some(
      (item) => item.kind === "drop" && item.name === "Drop fixture",
    ),
  );
  await page.locator(".vtree__name", { hasText: "Drop fixture" }).click();
  await page
    .getByRole("heading", { name: "Drop fixture", exact: true })
    .waitFor();
  assert.equal(
    await page.getByRole("link", { name: "Edit", exact: true }).count(),
    0,
  );
  same(await snapshot(page, base), before, "read-only drop");
  console.log("EDIT PASS read-only drop");
  await page.locator(".vtree__name", { hasText: "Unscoped" }).click();
  await page.getByRole("heading", { name: "Unscoped", exact: true }).waitFor();
  await checkExisting(page, base, "Unscoped", { unscoped: true });
}

async function rejectField(page, base, form, before, editCheck) {
  if (!editCheck) return;
  const save = form.getByRole("button", { name: "Save item", exact: true });
  const [selector, bad, , message] = editCheck;
  const field = form.locator(selector);
  const original = await field.inputValue();
  await field.fill(bad);
  await save.click();
  await expectInTray(page, message);
  same(await snapshot(page, base), before, "invalid field");
  await field.fill(original);
}
