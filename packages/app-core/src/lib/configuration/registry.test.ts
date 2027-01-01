import { describe, expect, it } from "vitest";
import { PREFS_PATH_ALIASES } from "./aliases.js";
import {
  BACKUP_COVERAGE,
  inventoryBackup,
  offlineBackupCoverage,
  sealedExportCoverage,
} from "./backup-coverage.js";
import { isForbiddenConfigPath } from "./forbidden.js";
import { PREFS_RESOURCE_KEY } from "./prefs-keys.js";
import { lookupConfigResource } from "./registry.js";

const deviceKey = "config/device-identity-key";
const header = "tomb/<id>/header";
const body = "tomb/<id>/body";

describe("lookupConfigResource ADV-01", () => {
  it("resolves every prefs alias to the same resource", () => {
    const keys = PREFS_PATH_ALIASES.map((alias) => lookupConfigResource(alias));
    expect(
      keys.every((item) => item.ok && item.resourceKey === PREFS_RESOURCE_KEY),
    ).toBe(true);
  });

  it("refuses traversal, encoded traversal, absolute paths, and ledgers", () => {
    for (const path of [
      ".config/../config/identity-grants",
      "..%2fconfig/identity-grants",
      "/etc/passwd",
      "config/identity-grants",
      "config/key-wrap",
      "tomb/personal/header",
      "config/index",
    ])
      expect(lookupConfigResource(path).ok, path).toBe(false);
  });
});

/**
 * Internal ledgers and concealed secrets are not configuration documents: no
 * spelling of their path resolves (ADR 0160 §5 for the device identity key).
 */

describe("forbidden configuration paths", () => {
  it.each([
    deviceKey,
    "CONFIG/Device-Identity-Key",
    "config/./device-identity-key",
    "config%2Fdevice-identity-key",
    "settings/device-identity-key.yaml",
    "config/identity-grants",
    "config/identity-pairwise-subjects",
    "CONFIG%2Fidentity-pairwise-subjects",
    "config/../config/device-identity-key",
  ])("refuses %s, however it is written", (path) => {
    expect(isForbiddenConfigPath(path)).toBe(true);
    expect(lookupConfigResource(path)).toEqual({
      ok: false,
      reason: "forbidden",
    });
  });

  it("still resolves the documented prefs path", () => {
    expect(isForbiddenConfigPath("settings/prefs.yaml")).toBe(false);
    expect(lookupConfigResource("settings/prefs.yaml").ok).toBe(true);
  });
});

describe("backup coverage", () => {
  it("sealed export includes header and body and omits prefs source", () => {
    const coverage = sealedExportCoverage();
    expect(coverage.format).toBe("opensesame-vault-export");
    expect(coverage.included).toEqual([header, body, deviceKey]);
    expect(coverage.complete).toBe(true);
    expect(coverage.omitted).toContain("config/prefs.source.yaml");
    expect(coverage.omitted).toContain("sessions/grants");
  });

  it("cannot claim completeness while omitting the vault body", () => {
    const incomplete = inventoryBackup({
      format: "opensesame-vault-export",
      paths: [header],
    });
    expect(incomplete.complete).toBe(false);
    expect(incomplete.omitted).toContain(body);
  });

  it("carries the device identity key in both formats, so a restore keeps the principal", () => {
    for (const coverage of [sealedExportCoverage(), offlineBackupCoverage()]) {
      expect(coverage.included).toContain(deviceKey);
      expect(coverage.omitted).not.toContain(deviceKey);
    }
    // A backup that cannot show the key is not complete, even with a body.
    const without = inventoryBackup({
      format: "opensesame-offline-backup",
      paths: [header, body],
    });
    expect(without.complete).toBe(false);
    expect(without.omitted).toContain(deviceKey);
  });

  it("offline backup uses the same required vault paths", () => {
    expect(offlineBackupCoverage().included).toEqual(
      sealedExportCoverage().included,
    );
    expect(
      BACKUP_COVERAGE.some((entry) => entry.kind === "not_restorable"),
    ).toBe(true);
  });
});
