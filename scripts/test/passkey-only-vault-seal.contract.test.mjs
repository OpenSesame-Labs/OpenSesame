/**
 * Pages production must not gain a password seal.
 *
 * Tests, fixtures, and test setup may call the legacy store. Production
 * Pages may only shrink this set. A new production file fails. The hint
 * line in Notes.tsx still names a password method and does not offer one.
 */

import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));

const PATTERNS = [
  ["vaultStore.create(", /vaultStore\.create\(/],
  ["enrollPassword", /\benrollPassword\b/],
  ["changeMasterPassword", /\bchangeMasterPassword\b/],
  ["password-unlock-tab", /activeMethod === "password"|\?\? "password"/],
  ["allowPasswordSealForTests", /\ballowPasswordSealForTests\b/],
  ["password-seal-test-only", /password-seal-test-only/],
  ["password-seal-test-install", /password-seal-test-install/],
];

/**
 * Production hits already on this branch's base. Pages UI is a later slice.
 * Delete an entry in the same change that removes the call.
 */
const PRE_SLICE_PAGES = [
  "apps/pages/src/screens/unlock/Notes.tsx [password-unlock-tab]",
];

function isTestOrFixture(rel) {
  const path = rel.split(sep).join("/");
  return (
    path.includes(".test.") ||
    path.includes(".fixture.") ||
    path.includes("/fixtures/") ||
    path.includes("/__tests__/") ||
    path.includes("test-support") ||
    path.includes("test-setup")
  );
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(?:ts|tsx|js|jsx|mjs)$/.test(name)) out.push(path);
  }
  return out;
}

/** Production hits under `dir`, as `repo-relative [pattern]`. */
function productionPasswordSealHits(dir, from = dir, patterns = PATTERNS) {
  const hits = [];
  for (const file of walk(dir)) {
    const rel = relative(from, file).split(sep).join("/");
    if (isTestOrFixture(rel)) continue;
    const text = readFileSync(file, "utf8");
    for (const [id, pattern] of patterns) {
      if (pattern.test(text)) hits.push(`${rel} [${id}]`);
    }
  }
  return hits.sort();
}

/**
 * The client CLI must not create or open the device vault with a master
 * password. A backup file's own password, and an item's secret, stay.
 */
const CLI_SEAL = [
  ["store.create(", /\bstore\.create\(/],
  ["vaultStore.create(", /vaultStore\.create\(/],
  ["store.unlock(", /\bstore\.unlock\(/],
  ["vaultStore.unlock(", /vaultStore\.unlock\(/],
  ["Master password:", /Master password:/],
  ["Master password again", /Master password again/],
];

test("a production path is refused and a test or fixture path is allowed", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "passkey-seal-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const files = {
    "src/screens/Door.tsx": "vaultStore.create(password)",
    "src/screens/Door.test.tsx": "vaultStore.create(password)",
    "src/fixtures/seed.ts": "enrollPassword(password)",
    "src/host/test-setup.ts": "allowPasswordSealForTests()",
    "src/screens/Unlock.tsx": 'activeMethod === "password"',
    "src/sections/Item.tsx": 'type="password"',
  };
  for (const [rel, text] of Object.entries(files)) {
    const path = join(dir, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  assert.deepEqual(productionPasswordSealHits(dir), [
    "src/screens/Door.tsx [vaultStore.create(]",
    "src/screens/Unlock.tsx [password-unlock-tab]",
  ]);
});

test("pages production password-seal hits are only the pre-slice door", () => {
  for (const hit of PRE_SLICE_PAGES) {
    assert.equal(isTestOrFixture(hit), false, hit);
  }
  assert.deepEqual(
    productionPasswordSealHits(join(root, "apps/pages/src"), root),
    PRE_SLICE_PAGES,
  );
});

test("cli production does not create or open a vault with a master password", () => {
  const hits = productionPasswordSealHits(
    join(root, "packages/cli/src"),
    root,
    CLI_SEAL,
  );
  const readme = readFileSync(join(root, "packages/cli/README.md"), "utf8");
  for (const [id, pattern] of CLI_SEAL) {
    if (pattern.test(readme)) hits.push(`packages/cli/README.md [${id}]`);
  }
  assert.deepEqual(hits.sort(), []);
});

test("cli production keeps an item secret and a backup file password", () => {
  const src = walk(join(root, "packages/cli/src"))
    .filter((file) => !isTestOrFixture(relative(root, file)))
    .map((file) => readFileSync(file, "utf8"))
    .join("\n");
  assert.match(src, /Secret value: /);
  assert.match(src, /Export password: /);
  assert.match(src, /Backup password: /);
  assert.doesNotMatch(src, /Master password:/);
});
