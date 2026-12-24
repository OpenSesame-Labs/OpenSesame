/**
 * Pages production must not gain a password seal.
 *
 * Tests, fixtures, and test setup may call the legacy store. Slice 01 does
 * not redraw the Pages door, so the five production files that already seal
 * or unlock with a password are the whole allowed set. That set may only
 * shrink. A new production file fails.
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
  "apps/pages/src/screens/UnlockScreen.tsx [password-unlock-tab]",
  "apps/pages/src/screens/door/CreateVaultForm.tsx [vaultStore.create(]",
  "apps/pages/src/screens/unlock/Notes.tsx [password-unlock-tab]",
  "apps/pages/src/screens/unlock/unlock-method-tabs.ts [password-unlock-tab]",
  "apps/pages/src/sections/settings/security/SecretKeyCard.tsx [enrollPassword]",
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
function productionPasswordSealHits(dir, from = dir) {
  const hits = [];
  for (const file of walk(dir)) {
    const rel = relative(from, file).split(sep).join("/");
    if (isTestOrFixture(rel)) continue;
    const text = readFileSync(file, "utf8");
    for (const [id, pattern] of PATTERNS) {
      if (pattern.test(text)) hits.push(`${rel} [${id}]`);
    }
  }
  return hits.sort();
}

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
