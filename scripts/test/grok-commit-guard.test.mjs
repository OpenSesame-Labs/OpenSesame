import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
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
import { assertCommitSignedByGrok } from "../dev/grok-commit-guard.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

test("grok-commit-guard rejects an unsigned commit line", () => {
  assert.throws(
    () =>
      assertCommitSignedByGrok({
        signature: "N",
        authorEmail: "noreply@x.ai",
      }),
    /refuses unsigned/,
  );
});

test("grok-commit-guard accepts cursor[bot] with Grok co-author when signed", () => {
  assert.doesNotThrow(() =>
    assertCommitSignedByGrok({
      signature: "G",
      authorEmail: "206951365+cursor[bot]@users.noreply.github.com",
      authorName: "cursor[bot]",
      message: "fix\n\nCo-authored-by: Grok <noreply@x.ai>",
    }),
  );
});

test("grok-commit-guard CLI rejects unsigned range in a temp repo", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "grok-guard-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = (args) => {
    const result = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return result;
  };
  run(["init", "-b", "main"]);
  mkdirSync(join(dir, "hooks"));
  run(["config", "user.email", "noreply@x.ai"]);
  run(["config", "user.name", "Grok"]);
  run(["config", "commit.gpgsign", "false"]);
  run(["config", "core.hooksPath", join(dir, "hooks")]);
  run(["commit", "--allow-empty", "-m", "base"]);
  writeFileSync(join(dir, "f.txt"), "x\n");
  run(["add", "f.txt"]);
  run(["commit", "-m", "unsigned"]);
  const guard = spawnSync(
    process.execPath,
    [
      join(root, "scripts/dev/grok-commit-guard.mjs"),
      "--range",
      "HEAD~1..HEAD",
    ],
    { cwd: dir, encoding: "utf8" },
  );
  assert.notEqual(guard.status, 0);
  assert.match(guard.stderr + guard.stdout, /refuses unsigned/);
});

const PASSWORD_SEAL_PATTERNS = [
  ["vaultStore.create(", /vaultStore\.create\(/],
  // A store reached as a bare name or as a member. `vaultStore.create(` and
  // `keystore.create(` are other identifiers: the first has its own pattern,
  // and the second is not a vault store.
  ["store.create(", /(?:(?<![\w.])store|\.store)\??\.create\(/],
  ["enrollPassword", /\benrollPassword\b/],
  ["changeMasterPassword", /\bchangeMasterPassword\b/],
  [
    "password-unlock-tab",
    /activeMethod === ["'`]password["'`]|\?\?\s*["'`]password["'`]/,
  ],
  ["allowPasswordSealForTests", /\ballowPasswordSealForTests\b/],
  ["runPasswordUnlockForTests", /\brunPasswordUnlockForTests\b/],
  ["createVaultWithPasswordForTests", /\bcreateVaultWithPasswordForTests\b/],
  ["passwordUnlockTestHost", /\bpasswordUnlockTestHost\b/],
  ["unlock-secret-guard", /unlock-secret-guard/],
];

const PRE_SLICE_APP_CORE_PASSWORD_SEAL = [
  "packages/app-core/src/lib/secret-fs/vault-on-files-tamper.conformance.ts [createVaultWithPasswordForTests]",
  "packages/app-core/src/lib/secret-fs/vault-on-files.conformance.ts [createVaultWithPasswordForTests]",
  "packages/app-core/src/lib/vault/master-wrap.ts [unlock-secret-guard]",
  "packages/app-core/src/lib/vault/protection/browser-lifecycle-ops.ts [changeMasterPassword]",
  "packages/app-core/src/lib/vault/protection/browser-lifecycle-ops.ts [unlock-secret-guard]",
  "packages/app-core/src/lib/vault/store-credential-api.ts [changeMasterPassword]",
  "packages/app-core/src/lib/vault/store-credential-api.ts [enrollPassword]",
  "packages/app-core/src/lib/vault/store-credential-api.ts [unlock-secret-guard]",
  "packages/app-core/src/lib/vault/store.ts [changeMasterPassword]",
  "packages/app-core/src/lib/vault/store.ts [enrollPassword]",
  "packages/app-core/src/lib/vault/store.ts [passwordUnlockTestHost]",
  "packages/app-core/src/lib/vault/store.ts [unlock-secret-guard]",
  "packages/app-core/src/lib/vault/unlock-secret-guard.ts [allowPasswordSealForTests]",
];

const PRE_SLICE_PAGES_PASSWORD_SEAL = [
  // The returning vault's password field, which moved out of UnlockScreen.tsx
  // into the form's field group when the first-run clamp was added.
  "apps/pages/src/screens/unlock/Notes.tsx [password-unlock-tab]",
  "apps/pages/src/screens/unlock/UnlockFields.tsx [password-unlock-tab]",
  "apps/pages/src/screens/unlock/unlock-method-tabs.ts [password-unlock-tab]",
  "apps/pages/src/sections/settings/security/SecretKeyCard.tsx [enrollPassword]",
];

function isTestOrFixture(rel) {
  const path = rel.split(sep).join("/");
  return (
    path.includes(".test.") ||
    path.includes(".fixture.") ||
    path.includes(".test-support.") ||
    path.includes("/fixtures/") ||
    path.includes("/__tests__/") ||
    path.endsWith("/host/test-setup.ts") ||
    path.endsWith("/src/test-setup.ts")
  );
}

function walkPasswordSealDir(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walkPasswordSealDir(path, out);
    else if (/\.(?:ts|tsx|js|jsx|mjs)$/.test(name)) out.push(path);
  }
  return out;
}

function productionPasswordSealHits(dir, from = dir) {
  const hits = [];
  for (const file of walkPasswordSealDir(dir)) {
    const rel = relative(from, file).split(sep).join("/");
    if (isTestOrFixture(rel)) continue;
    const text = readFileSync(file, "utf8");
    for (const [id, pattern] of PASSWORD_SEAL_PATTERNS) {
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
    "src/sections/settings/unlock-methods-panel.test-support.tsx":
      "enrollPassword(x)",
    "src/screens/Unlock.tsx": 'activeMethod === "password"',
    "src/sections/Item.tsx": 'type="password"',
  };
  for (const [rel, text] of Object.entries(files)) {
    const path = join(dir, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  mkdirSync(join(dir, "src/vault"), { recursive: true });
  writeFileSync(
    join(dir, "src/vault/open.ts"),
    "async function open(store) { await store.create(password) }",
  );
  // Reached through a member, and an optional chain.
  writeFileSync(
    join(dir, "src/vault/member.ts"),
    "class Open { async run() { await this.store?.create(password) } }",
  );
  // A store that is part of another identifier is not `store`.
  writeFileSync(
    join(dir, "src/vault/keystore.ts"),
    "keystore.create(password)",
  );
  writeFileSync(join(dir, "src/vault/ours.ts"), "ourStore.create(password)");
  // The guard may not read one vaultStore call as a bare store call too.
  writeFileSync(join(dir, "src/screens/Other.tsx"), "vaultStore.create(x)");
  assert.deepEqual(productionPasswordSealHits(dir), [
    "src/screens/Door.tsx [vaultStore.create(]",
    "src/screens/Other.tsx [vaultStore.create(]",
    "src/screens/Unlock.tsx [password-unlock-tab]",
    "src/vault/member.ts [store.create(]",
    "src/vault/open.ts [store.create(]",
  ]);
});

test("app-core production password-seal hits match the allowlist", () => {
  for (const hit of PRE_SLICE_APP_CORE_PASSWORD_SEAL) {
    assert.equal(isTestOrFixture(hit.split(" [")[0]), false, hit);
  }
  assert.deepEqual(
    productionPasswordSealHits(join(root, "packages/app-core/src"), root),
    PRE_SLICE_APP_CORE_PASSWORD_SEAL,
  );
});

test("pages production password-seal hits are only the pre-slice door", () => {
  for (const hit of PRE_SLICE_PAGES_PASSWORD_SEAL) {
    assert.equal(isTestOrFixture(hit), false, hit);
  }
  assert.deepEqual(
    productionPasswordSealHits(join(root, "apps/pages/src"), root),
    PRE_SLICE_PAGES_PASSWORD_SEAL,
  );
});
