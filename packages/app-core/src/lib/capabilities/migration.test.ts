/** @vitest-environment jsdom */
/** Personal-local boot uses existing records to suggest capabilities and persisted selections to decide defaults. */
import type { JsonObject } from "@opensesame/os-domain";
import { beforeEach, describe, expect, it } from "vitest";
import {
  approved,
  bootPersonalLocal,
  draftFor,
  durable,
  freshRealm,
} from "./__tests__/harness.js";
import { type LegacySource, reviewLegacyConfiguration } from "./migration.js";
import { compositionStore as store } from "./store.js";
import {
  applyPersonalLocalPwaDefaults,
  needsPersonalLocalPwaDefaults as needsDefaults,
} from "./store-pwa-defaults.js";

beforeEach(freshRealm);

function save(key: LegacySource, record: JsonObject) {
  durable.set(key, JSON.stringify(record));
}

describe("reviewLegacyConfiguration", () => {
  it("names the capabilities the old records suggest", () => {
    save("settings.v1", {
      hostApi: "",
      identityApi: "https://id.example.test",
      daemonApi: "",
      signIn: {
        builtin: true,
        providers: [
          {
            providerId: "okta",
            issuer: "https://okta.example.test",
            clientId: "abc",
            label: "Okta",
          },
        ],
      },
    });
    save("setup.v1", {
      completedAt: "2026-01-01T00:00:00Z",
      ways: ["builtin", "okta"],
    });
    save("model-provider.v1", { kind: "hosted" });
    save("connector-directory.v1", { endpoint: "https://nango.example.test" });

    const review = reviewLegacyConfiguration();
    expect(new Set(review.suggestions.map((s) => s.capability))).toEqual(
      new Set([
        "connectors.external",
        "identity.federation",
        "support.remote-ai",
      ]),
    );
    expect(review.enabled).toEqual([]);
    for (const s of review.suggestions) {
      expect(s.evidence).not.toMatch(/example\.test|okta|abc/i);
    }
  });

  it("does not read a skipped tab or an empty record as anything", () => {
    save("setup.v1", {
      completedAt: "2026-01-01T00:00:00Z",
      ways: ["builtin"],
      skipped: ["connectors", "ai", "identity"],
    });
    save("model-provider.v1", { kind: "none" });
    expect(reviewLegacyConfiguration()).toEqual({
      suggestions: [],
      enabled: [],
    });
  });

  it("S19-B: a review changes nothing in the plan", async () => {
    save("model-provider.v1", { kind: "local" });
    await bootPersonalLocal();
    const before = store.getSnapshot();
    const review = store.legacyReview();
    expect(review.suggestions.map((s) => s.capability)).toEqual([
      "support.local-ai",
    ]);
    expect(store.getSnapshot()).toBe(before);
    expect(approved(store)).toEqual(["settings.core", "vault.passwords"]);
  });
});

async function commitEmpty(revision: string) {
  const { draft, receipt } = draftFor(store, [], revision);
  expect((await store.commit(draft, receipt)).status).toBe("committed");
}

describe("personal-local PWA defaults on boot", () => {
  async function boot() {
    await bootPersonalLocal();
    await applyPersonalLocalPwaDefaults(store);
    return store.getSnapshot();
  }

  it("commits Access and browser-local IAM when nothing is persisted", async () => {
    const { selection } = await boot();
    expect(selection?.selectedOptional).toEqual([
      "access.authority",
      "identity.local-iam",
    ]);
    expect(selection?.delivery).toEqual({
      prefetch: "selected",
      offlineCache: "selected-only",
    });
  });

  it("leaves external telemetry off and preserves an explicit opt-out", async () => {
    const { plan } = await boot();
    expect(plan?.capabilities["telemetry.external"]?.approved).toBe(false);
    await commitEmpty("off");
    expect((await boot()).selection?.selectedOptional).toEqual([]);
  });

  it("does not change the selection on a second boot", async () => {
    const { selection } = await boot();
    expect((await boot()).selection).toStrictEqual(selection);
  });
});

describe("needsPersonalLocalPwaDefaults", () => {
  beforeEach(() => bootPersonalLocal());

  it("is true with no persisted selection", () => {
    expect(needsDefaults(store.getSnapshot())).toBe(true);
  });

  it("is true for a legacy empty selection with no consent receipt", () => {
    const snap = store.getSnapshot();
    const { draft } = draftFor(store, [], "legacy");
    expect(draft.installationId).toBe(snap.plan?.identity.installationId);
    expect(needsDefaults({ ...snap, selection: draft, receipt: null })).toBe(
      true,
    );
  });

  it("is false once a receipt exists", async () => {
    await commitEmpty("legacy");
    expect(needsDefaults(store.getSnapshot())).toBe(false);
  });
});
