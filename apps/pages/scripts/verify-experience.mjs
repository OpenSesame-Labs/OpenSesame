#!/usr/bin/env node
/**
 * Product-experience contract suite. Drives shipped modules for prefs,
 * navigation, recipes, OIDC claims/workload, SCIM groups, replica enrollment,
 * and optional Pages browser gates when dist + Chromium are present.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { experiencePackages } from "./lib/experience-packages.mjs";

function isString(value) {
  return Object.prototype.toString.call(value) === "[object String]";
}

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const oauth2ProxyCandidates = [
  process.env.OAUTH2_PROXY_BIN,
  "/tmp/oauth2-proxy-smoke/oauth2-proxy-v7.8.2.linux-arm64/oauth2-proxy",
  "/tmp/oauth2-proxy-smoke/oauth2-proxy",
].filter((path) => isString(path) && path.length > 0);
for (const candidate of oauth2ProxyCandidates) {
  if (existsSync(candidate)) {
    process.env.OAUTH2_PROXY_BIN = candidate;
    process.env.OPENSESAME_REQUIRE_OAUTH2_PROXY = "1";
    break;
  }
}
const pages = join(root, "apps/pages");

function run(filter, args) {
  const result = spawnSync(
    "npm",
    ["exec", "-w", filter, "--", "vitest", "run", "--maxWorkers=4", ...args],
    { cwd: root, stdio: "inherit", env: process.env },
  );
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function runPagesScript(script) {
  const result = spawnSync("node", [join(pages, "scripts", script)], {
    cwd: root,
    stdio: "inherit",
    env: {
      ...process.env,
      VITE_BASE: process.env.VITE_BASE ?? "/OpenSesame/",
    },
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const reached = experiencePackages(process.env.EXPERIENCE_PACKAGES);

if (reached("@opensesame/app-core")) {
  run("@opensesame/app-core", [
    "src/lib/configuration",
    "src/lib/vault/item-types.test.ts",
    "src/lib/site-broker-delivery.test.ts",
  ]);
}

if (reached("@opensesame/pages")) {
  run("@opensesame/pages", [
    "src/sections/settings/page-tree.test.ts",
    "src/sections/settings/ItemTypesPanel.test.tsx",
    "src/sections/identity/ApplicationSurfaces.test.tsx",
    "src/sections/identity/LocalApplicationSettings.test.tsx",
    "src/sections/identity/management.test.tsx",
    "src/sections/SettingsSection.test.tsx",
    "src/sections/settings/GeneralPrefsPanel.test.tsx",
    "src/lib/keymap.behavior.test.ts",
  ]);
}

const oauthArgs = [
  "src/__tests__/project-account-claims.test.ts",
  "src/__tests__/client-credentials.test.ts",
  "src/__tests__/create-provider-callbacks.test.ts",
].filter((path) => existsSync(join(root, "packages/oauth-provider", path)));
if (oauthArgs.length > 0 && reached("@opensesame/oauth-provider")) {
  run("@opensesame/oauth-provider", oauthArgs);
}

const scimArgs = [
  "src/__tests__/scim.test.ts",
  "src/__tests__/scim-groups.test.ts",
  "src/__tests__/enrollment-tickets.test.ts",
  "src/__tests__/replica-enrollment.test.ts",
  "src/__tests__/replica-scim.test.ts",
  "src/__tests__/adv-23-admin.test.ts",
  "src/__tests__/oauth-claims.test.ts",
  "src/__tests__/adv-34-ldap.test.ts",
  "src/__tests__/client-credentials-token.test.ts",
  "src/__tests__/client-credentials-db.test.ts",
  "src/__tests__/replica-cc-scim.test.ts",
  "src/__tests__/oauth2-proxy-contract.test.ts",
  "src/__tests__/oauth2-proxy-live.test.ts",
].filter((path) => existsSync(join(root, "packages/control-plane", path)));
if (scimArgs.length > 0 && reached("@opensesame/control-plane")) {
  run("@opensesame/control-plane", scimArgs);
}

const migrateArgs = ["tests/migrate-0027-0028.test.ts"].filter((path) =>
  existsSync(join(root, "packages/database", path)),
);
if (migrateArgs.length > 0 && reached("@opensesame/database")) {
  run("@opensesame/database", migrateArgs);
}

// The child walks run from the repository root. Resolve a relative override
// here so they all inspect the same build the preflight checked.
const custom = process.env.PAGES_VERIFY_DIST;
const dist = custom ? resolve(custom) : join(pages, "dist");
const built = existsSync(join(dist, "index.html"));
const chromium =
  process.env.PLAYWRIGHT_CHROMIUM ||
  (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : "");
if (process.env.OPENSESAME_VERIFY_PAGES === "0") {
  console.log(
    "verify:experience: browser gates disabled by OPENSESAME_VERIFY_PAGES=0.",
  );
} else if (!built && !custom) {
  console.log(
    "verify:experience: browser gates skipped. Run VITE_BASE=/OpenSesame/ npm run build -w @opensesame/pages first.",
  );
} else {
  if (!built) throw new Error(`No index.html in PAGES_VERIFY_DIST (${dist}).`);
  if (chromium && !existsSync(chromium)) {
    throw new Error(`PLAYWRIGHT_CHROMIUM does not exist (${chromium}).`);
  }
  process.env.PAGES_VERIFY_DIST = dist;
  if (chromium && !process.env.PLAYWRIGHT_CHROMIUM) {
    process.env.PLAYWRIGHT_CHROMIUM = chromium;
  }
  runPagesScript("verify-static-origin.mjs");
  runPagesScript("verify-keyboard.mjs");
  runPagesScript("verify-mobile.mjs");
  runPagesScript("verify-auth-flow.mjs");
  runPagesScript("verify-local-iam.mjs");
  runPagesScript("verify-experience-journeys.mjs");
}
