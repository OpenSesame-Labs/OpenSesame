import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as nodeTest from "node:test";
import {
  MISE_LEGACY_MAIN_PREFIX,
  cacheHitLine,
  directoryHasFile,
} from "./ci-cache-seed.mjs";

// quality:test loads this file with Vitest. The CD contract also runs under node --test.
const { describe, it } =
  process.env.VITEST === "true" ? await import("vitest") : nodeTest;

describe("cache hit log lines", () => {
  const npm = "npm-download-v2-Linux-";
  const npmKey = `${npm}lock-abc`;
  const npmPrefix = `${npm}seed-main-`;
  const rust = "v0-rust-rust-build";
  const ghcr = "v0-rust-ghcr-opensesame-amd64";
  const full = "v0-rust-rust-build-X64-Linux-x64-abc-deadbeef";
  const legacy = "mise-v1-linux-x64-ubuntu24-abc-p691-def";
  const seed = `${npmPrefix}from-main`;
  const other = `${npm}other-1`;

  function fixture(name, primaryKey, mainSeedPrefixes) {
    return (title, changes, expected) =>
      it(title, () => {
        const input = {
          cacheHit: "false",
          primaryKey,
          mainSeedPrefixes,
          ...changes,
        };
        assert.equal(cacheHitLine(name, input), `${name} cache: ${expected}`);
      });
  }
  const npmLog = fixture("npm", npmKey, [npmPrefix]);
  const miseLog = fixture("mise", "mise-v2-Linux-node-lock-new", [
    "mise-v2-Linux-seed-main-node-",
    MISE_LEGACY_MAIN_PREFIX,
  ]);
  const rustLog = fixture("rust", rust, [`${rust}-`]);
  const imageLog = fixture("rust-ghcr", ghcr, [`${ghcr}-`]);
  npmLog(
    "reports a primary key hit",
    { cacheHit: "true", matchedKey: npmKey },
    `primary key hit ${npmKey}`,
  );
  npmLog(
    "reports a restore-key fallback to the main seed prefix",
    { primaryKey: `${npm}lock-pr`, matchedKey: seed },
    `restore-key fallback to main prefix ${npmPrefix} matched ${seed}`,
  );
  miseLog(
    "treats the historical mise prefix as a main seed",
    { cacheHit: false, matchedKey: legacy },
    `restore-key fallback to main prefix ${MISE_LEGACY_MAIN_PREFIX} matched ${legacy}`,
  );
  rustLog(
    "reports a miss when nothing matched and the probe directory is empty",
    { matchedKey: "", probeHasPayload: false },
    `miss primary ${rust}`,
  );
  imageLog(
    "labels a configured primary as a prefix when Swatinem digests are omitted",
    { matchedKey: "", probeHasPayload: false, primaryIsPrefix: true },
    `miss primary prefix ${ghcr}`,
  );
  imageLog(
    "reports the full primary key when the action provides it on a hit",
    {
      mainSeedPrefixes: [],
      cacheHit: "true",
      matchedKey: full,
      primaryIsPrefix: true,
    },
    `primary key hit ${full}`,
  );
  rustLog(
    "reports a rust restore-key fallback when the registry probe has files",
    { probeHasPayload: true },
    `restore-key fallback to main prefix ${rust}-`,
  );
  npmLog(
    "names a non-main restore key without calling it a main seed",
    { matchedKey: other },
    `restore-key prefix used ${other}`,
  );
});

describe("directoryHasFile", () => {
  it("is false for a missing directory and true once a file exists", () => {
    const root = mkdtempSync(join(tmpdir(), "cache-seed-"));
    try {
      assert.equal(directoryHasFile(join(root, "missing")), false);
      assert.equal(directoryHasFile(root), false);
      mkdirSync(join(root, "registry", "cache"), { recursive: true });
      assert.equal(directoryHasFile(root), false);
      writeFileSync(join(root, "registry", "cache", "crate.crate"), "x");
      assert.equal(directoryHasFile(root), true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
