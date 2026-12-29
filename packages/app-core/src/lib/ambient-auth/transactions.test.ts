/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { localStore } from "../../ports.js";
import { memoryStorage } from "../../test-host.js";
import { parseAuthCallback } from "../federation-callback.js";
import { completeAmbientIfPresent } from "./complete.js";
import { exchangeAmbientCode } from "./oidc.js";
import { providerConnectionKey } from "./provider.js";
import {
  cancelTransaction,
  claimTransaction,
  consumeTransaction,
  createMemoryTransactionStore,
  createTransaction,
  inspectLegacyPending,
  legacyPendingUsableForAmbient,
  lookupTransaction,
  persistTransaction,
  resetTransactionStore,
  useTransactionStore,
} from "./transactions.js";

const provider = "https://idp.example";
const key = providerConnectionKey({
  protocol: "oidc",
  issuer: provider,
  clientId: "spa",
});

function tx(
  state: string,
  {
    issuer = provider,
    tokenEndpoint = "",
    jwksUri = "",
    generation = 1,
    transactionId = "tx1",
  } = {},
) {
  const now = Date.now();
  return createTransaction({
    transactionId,
    state,
    nonce: "nonce-value-16chars",
    verifier: "verifier",
    createdAt: now,
    expiresAt: now + 60_000,
    issuer,
    clientId: "spa",
    redirectUri: "https://app.example/",
    tokenEndpoint: tokenEndpoint || `${issuer}/token`,
    jwksUri: jwksUri || `${issuer}/jwks`,
    intent: {
      kind: "ambient",
      policyRevision: "rev1",
      selectedProviderKey: key,
    },
    policyRevision: "rev1",
    generation,
    providerKey: key,
    transport: "silent-redirect",
  });
}

beforeEach(() => {
  useTransactionStore(createMemoryTransactionStore());
});
afterEach(() => {
  vi.unstubAllGlobals();
  resetTransactionStore();
});

describe("ambient transactions", () => {
  it("OIDC-STATE: missing/wrong state does not consume another record", () => {
    persistTransaction(tx("live-state"));
    expect(claimTransaction("other", "tab-a")).toBeNull();
    expect(lookupTransaction("live-state")?.status).toBe("pending");
  });

  it("LIFE-CALLBACKRACE: second claimer cannot consume", () => {
    persistTransaction(tx("s1"));
    expect(claimTransaction("s1", "tab-a")?.claimOwner).toBe("tab-a");
    expect(claimTransaction("s1", "tab-b")).toBeNull();
    expect(consumeTransaction("s1", "tab-b")).toBe(false);
    expect(consumeTransaction("s1", "tab-a")).toBe(true);
  });

  it("OIDC-ERROR-STATE: error parser keeps uncorrelated callbacks distinct", () => {
    const parsed = parseAuthCallback("?error=login_required");
    expect(parsed.kind).toBe("error");
    if (parsed.kind === "error") expect(parsed.state).toBeNull();
  });

  it("OIDC-DUPLICATES: success plus error is refused", () => {
    const parsed = parseAuthCallback("?code=abc&error=login_required&state=s");
    expect(parsed).toEqual({ kind: "malformed", reason: "duplicate_params" });
  });

  it("OIDC-LEGACY: legacy pending cannot be used for ambient", () => {
    expect(legacyPendingUsableForAmbient()).toBe(false);
    localStore().setItem(
      "opensesame:federation:pkce",
      JSON.stringify({ state: "old", verifier: "v" }),
    );
    const legacy = inspectLegacyPending();
    expect(legacy?.intentMissing).toBe(true);
    expect(legacy?.createdAt).toBeUndefined();
  });

  it("LIFE-TIMEOUT: cancelled records refuse late consume", () => {
    persistTransaction(tx("late"));
    cancelTransaction("late");
    expect(claimTransaction("late", "tab-a")).toBeNull();
    expect(consumeTransaction("late", "tab-a")).toBe(false);
  });
});

function pending(state: string, issuer = provider) {
  return tx(state, { issuer, generation: 0, transactionId: "tx-a" });
}

describe("completeAmbientIfPresent", () => {
  it("OIDC-MIXUP: provider B callback cannot consume provider A transaction", async () => {
    vi.stubGlobal("localStorage", memoryStorage());
    persistTransaction(pending("state-a"));
    persistTransaction(pending("state-b", "https://other.example"));
    await expect(
      completeAmbientIfPresent(
        "?code=abc&state=state-a&iss=https://other.example",
      ),
    ).rejects.toMatchObject({
      code: "mixup",
    });
    expect(lookupTransaction("state-b")?.status).toBe("pending");
    expect(lookupTransaction("state-a")?.status).toBe("cancelled");
  });
});

describe("exchangeAmbientCode endpoint pin", () => {
  it.each([
    ["the token endpoint", { tokenEndpoint: "https://attacker.example/token" }],
    ["the JWKS", { jwksUri: "https://attacker.example/jwks" }],
  ] as const)(
    "does not post the code when %s is another origin",
    async (_, endpoint) => {
      const fetchImpl = vi.fn();
      await expect(
        exchangeAmbientCode(
          tx("state-a", { generation: 0, transactionId: "tx-a", ...endpoint }),
          "code",
          fetchImpl,
        ),
      ).rejects.toMatchObject({ code: "untrusted_issuer" });
      expect(fetchImpl).not.toHaveBeenCalled();
    },
  );
});
