import { describe, expect, it } from "vitest";
import { PREFS_PATH_ALIASES } from "./aliases.js";
import { isForbiddenConfigPath } from "./forbidden.js";
import { PREFS_RESOURCE_KEY } from "./prefs-keys.js";
import { lookupConfigResource } from "./registry.js";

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
    "config/device-identity-key",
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
