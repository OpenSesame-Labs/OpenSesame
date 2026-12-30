import { afterEach, describe, expect, it, vi } from "vitest";
import { configureHost } from "../host.js";
import { createTestHost } from "../test-host.js";
import { defaultCapabilityConnectors } from "./capabilities.js";
import { LAST_VAULT_KEY } from "./last-vault.js";
import { PROJECTS_KEY } from "./projects-state.js";

afterEach(() => {
  configureHost(createTestHost());
  vi.resetModules();
});

async function seedSettings(perVault = false) {
  const kv = await import("./kv.js");
  const settings = await import("./settings.js");
  kv.kvSet(
    "settings.v1",
    JSON.stringify({
      hostApi: "",
      identityApi: "",
      daemonApi: "",
      capabilityConnectors: {
        encryption: { providerId: "aws-kms" },
        ...(!perVault && { history: { providerId: "github" } }),
      },
      ...(perVault && { capabilityConnectorsByVault: {} }),
    }),
  );
  const current = () => settings.loadSettings().capabilityConnectors;
  return {
    kv,
    save: (
      overrides: Partial<ReturnType<typeof defaultCapabilityConnectors>>,
    ) =>
      settings.saveSettings({
        ...settings.loadSettings(),
        capabilityConnectors: {
          ...defaultCapabilityConnectors(),
          ...overrides,
        },
      }),
    select: (activeId: string) =>
      kv.kvSet(PROJECTS_KEY, JSON.stringify({ v: 1, activeId })),
    checkProvider: (id: string) =>
      expect(current().encryption.providerId).toBe(id),
    historyRemote: () => current().history.remote,
  };
}

describe("capability bindings per vault", () => {
  it("keeps a legacy map on personal and defaults everywhere else", async () => {
    const { kv, save, select, checkProvider, historyRemote } =
      await seedSettings();
    checkProvider("aws-kms");

    select("prj_other");
    checkProvider("webcrypto");
    expect(historyRemote()).toBeUndefined();

    save({
      history: {
        providerId: "github",
        remote: "https://github.com/other/store.git",
      },
    });

    select("personal");
    checkProvider("aws-kms");
    expect(historyRemote()).toBeUndefined();

    select("prj_other");
    checkProvider("webcrypto");
    expect(historyRemote()).toBe("https://github.com/other/store.git");

    kv.kvSet(LAST_VAULT_KEY, "guest");
    checkProvider("webcrypto");
    expect(historyRemote()).toBeUndefined();

    save({ encryption: { providerId: "gcp-kms" } });

    kv.kvDelete(LAST_VAULT_KEY);
    select("personal");
    checkProvider("aws-kms");

    kv.kvSet(LAST_VAULT_KEY, "guest");
    checkProvider("gcp-kms");

    kv.kvDelete(LAST_VAULT_KEY);
    select("prj_other");
    expect(historyRemote()).toBe("https://github.com/other/store.git");

    // SAFETY: the settings json this test wrote keeps the vault connector map.
    const stored = JSON.parse(kv.kvGet("settings.v1") ?? "{}") as {
      capabilityConnectorsByVault: Record<
        string,
        { encryption: { providerId: string } }
      >;
    };
    for (const [vault, id] of Object.entries({
      personal: "aws-kms",
      guest: "gcp-kms",
      prj_other: "webcrypto",
    })) {
      expect(
        stored.capabilityConnectorsByVault[vault]?.encryption.providerId,
        vault,
      ).toBe(id);
    }
  });

  it("does not treat a legacy map as another tomb when per-vault storage exists", async () => {
    const { checkProvider } = await seedSettings(true);
    checkProvider("webcrypto");
  });
});
