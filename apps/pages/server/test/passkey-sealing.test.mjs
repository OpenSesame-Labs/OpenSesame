import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = (file) => readFileSync(join(root, file), "utf8");

// Preserve the production boundary even if a future screen bypasses the door.
// The browser fixtures must follow the same rule as the application.
test("ADR 0235 forbids typed vault creation and password enrollment in Pages", () => {
  const src = "apps/pages/src";
  for (const file of readdirSync(join(root, src), { recursive: true })) {
    if (!/\.tsx?$/.test(file) || /\.(test|fixture|test-support)\./.test(file))
      continue;
    const source = read(join(src, file));
    assert.doesNotMatch(
      source,
      /\b(?:createWithPin|enrollPassword|changeMasterPassword)\s*\(/,
      file,
    );
    assert.doesNotMatch(
      source,
      /\b(?:vaultStore|store|useVaultStore\(\))\s*\??\.\s*create\s*\(/,
      file,
    );
  }
  for (const file of [
    "screens/door/CreateVaultForm.tsx",
    "screens/unlock/unlock-form-paths.ts",
    "modules/sharing.live/live-join-ask-state.ts",
  ]) {
    assert.match(read(join(src, file)), /\.createWithPasskey\(/, file);
  }
  assert.match(
    read(join(src, "sections/settings/VaultKeyProtectionCeremonies.tsx")),
    /rotateCompromisedRoot\(\s*\{\s*passkey: true,?\s*\}/,
  );
});

test("agent instructions and design rules retain the passkey-only standing rule", () => {
  assert.match(
    read("docs/adr/README.md"),
    /0235-passkey-only-vault-sealing.md.*Vault sealing requires a passkey/,
  );
  for (const file of [
    ".github/copilot-instructions.md",
    "AGENTS.md",
    "CLAUDE.md",
    "docs/adr/0180-vaults-are-sealed-by-passkey-not-password.md",
    "docs/adr/0232-a-new-vault-is-one-page-and-a-password.md",
    "docs/adr/0235-passkey-only-vault-sealing.md",
    "docs/contributing/agent-routines.md",
    "docs/contributing/agent-setup.md",
    "docs/contributing/cloud-agents.md",
    "docs/contributing/design-rules.md",
    "skills/README.md",
    "skills/local-debug-session/SKILL.md",
    "skills/opensesame-clis/SKILL.md",
    "skills/security-review/SKILL.md",
    "skills/verify-formal-onboarding-recovery/SKILL.md",
    "skills/verify-formal-vault/SKILL.md",
    "skills/visual-evidence/SKILL.md",
  ]) {
    const text = read(file);
    assert.match(text, /Vault sealing requires a passkey/i, file);
    assert.match(text, /Never seal a vault with a password, PIN/i, file);
    assert.doesNotMatch(
      text,
      /a password may seal a new vault|a strong password, or with a passkey|a passkey or PIN is a link away/i,
      file,
    );
  }
});

test("browser journeys use a passkey for sealing and subsequent unlock", () => {
  const scripts = "apps/pages/scripts";
  for (const file of readdirSync(join(root, scripts), { recursive: true })) {
    if (!/\.(mjs|ts)$/.test(file)) continue;
    assert.doesNotMatch(
      read(join(scripts, file)),
      /\b(?:sealWithPin|sealPin|seedPasswordVault)\b|\bvaultStore\.(?:create|createWithPin|enrollPassword)\s*\(/,
      file,
    );
  }
  for (const file of [
    "lib/j-config-journey.mjs",
    "lib/tutorial-walk.mjs",
    "verify-trusted-unlock.mjs",
  ]) {
    const source = read(join(scripts, file));
    assert.match(source, /unlockWithPasskey|Unlock with passkey/, file);
    assert.doesNotMatch(source, /getByLabel\(["']PIN["']/, file);
  }
});
