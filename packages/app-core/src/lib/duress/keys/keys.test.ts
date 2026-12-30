import { MAX_PBKDF2_ITERATIONS } from "@opensesame/vault-core";
import { describe, expect, it } from "vitest";
import {
  MAX_PIN_LENGTH,
  MIN_PIN_LENGTH,
  PIN_PBKDF2_ITERATIONS,
} from "../../vault/unlock-methods.js";
import {
  createIndependentCompartmentKey,
  openPrfAndCode,
  openProfileSlot,
  sealPrfAndCode,
  sealProfileSlot,
} from "../crypto/slots.js";
import {
  type CompartmentTopology,
  DURESS_PIN_MAX,
  DURESS_PIN_MIN,
  DURESS_PIN_PBKDF2_ITERATIONS,
  DURESS_PIN_PBKDF2_ITERATIONS_MAX,
  DuressKdfError,
  WRAPPER_CATALOG,
  assertDuressCodeLength,
  assertDuressKdfIterations,
  assertDuressKdfParams,
  assertIndependentIsolation,
  assertNoSilentBypass,
  canBootstrapActivationWithoutProtectedRoot,
  createIndependentNode,
  createSharedRootNode,
  inventoryFromVaultSignals,
  inventoryWrappers,
  listIndependentCompartmentRefs,
  survivingAlternateWrappers,
} from "./index.js";

describe("duress PIN floors (KEYS-D)", () => {
  it("matches unlock-methods floors", () => {
    expect(DURESS_PIN_MIN).toBe(MIN_PIN_LENGTH);
    // ADR 0155 keeps duress at 12 digits. The vault PIN ceiling is higher.
    expect(DURESS_PIN_MAX).toBe(12);
    expect(MAX_PIN_LENGTH).toBeGreaterThan(DURESS_PIN_MAX);
    expect(DURESS_PIN_PBKDF2_ITERATIONS).toBe(PIN_PBKDF2_ITERATIONS);
    expect(DURESS_PIN_PBKDF2_ITERATIONS).toBe(1_200_000);
  });

  it("rejects short codes and cheap KDF metadata", () => {
    expect(() => assertDuressCodeLength("1234567")).toThrow(/code length/);
    expect(() => assertDuressKdfIterations(1000)).toThrow(/below PIN floor/);
    expect(() => assertDuressKdfIterations(10_000_001)).toThrow(/unbounded/);
  });
});

function sharedAndIndependent(
  compartmentRef: string,
  sharedFirst: boolean,
): CompartmentTopology {
  const { node } = createIndependentNode({ compartmentRef, keyEpoch: 1 });
  const shared = createSharedRootNode({
    compartmentRef: "c-shared",
    sharedRootRef: "root-1",
    keyEpoch: 1,
  });
  return {
    vaultRef: "v1",
    nodes: sharedFirst ? [shared, node] : [node, shared],
  };
}

describe("compartment topology (KEYS-A/B)", () => {
  it("refuses shared-root isolation claims", () => {
    const topology = sharedAndIndependent("c-indep", false);
    expect(() => assertIndependentIsolation(topology, ["c-shared"])).toThrow(
      /independent_keys_required/,
    );
    assertIndependentIsolation(topology, ["c-indep"]);
    expect(
      canBootstrapActivationWithoutProtectedRoot(topology, ["c-indep"]),
    ).toBe(true);
    expect(
      canBootstrapActivationWithoutProtectedRoot(topology, ["c-shared"]),
    ).toBe(false);
  });
});

describe("wrapper inventory (KEYS-C)", () => {
  it("discloses surviving alternate wrappers", () => {
    const enrolled = ["password", "pin", "webauthn_prf"] as const;
    expect(inventoryWrappers([...enrolled])).toHaveLength(3);
    const warnings = survivingAlternateWrappers([...enrolled], {
      twoInputRequired: true,
      holdActive: false,
    });
    expect(warnings.length).toBeGreaterThan(0);
    expect(() =>
      assertNoSilentBypass([...enrolled], {
        twoInputRequired: true,
        holdActive: false,
      }),
    ).toThrow(/alternate_unlock_bypass/);
  });
});

describe("slot + prf-and-code crypto (KEYS-C/E)", () => {
  it("rejects wrong context and requires both PRF and code", async () => {
    const key = createIndependentCompartmentKey();
    const slot = await sealProfileSlot({
      code: "12345678",
      slotId: "s1",
      profileId: "p1",
      vaultRef: "v1",
      deviceBindingRef: "d1",
      policyRevision: 1,
      keyEpoch: 1,
      plaintext: {
        compartmentKey: key,
        actionCapability: null,
        presentation: "restricted",
      },
    });
    expect(
      await openProfileSlot("12345678", slot, {
        vaultRef: "other",
        deviceBindingRef: "d1",
        policyRevision: 1,
        keyEpoch: 1,
      }),
    ).toBeNull();
    expect(
      await openProfileSlot("87654321", slot, {
        vaultRef: "v1",
        deviceBindingRef: "d1",
        policyRevision: 1,
        keyEpoch: 1,
      }),
    ).toBeNull();

    const prf = crypto.getRandomValues(new Uint8Array(32));
    const env = await sealPrfAndCode({
      prfOutput: prf,
      code: "87654321",
      compartmentKey: key,
      profileId: "p1",
      vaultRef: "v1",
      policyRevision: 1,
      keyEpoch: 1,
    });
    expect(
      await openPrfAndCode({ prfOutput: prf, code: null, envelope: env }),
    ).toBeNull();
    expect(
      await openPrfAndCode({
        prfOutput: null,
        code: "87654321",
        envelope: env,
      }),
    ).toBeNull();
    const wrongPrf = crypto.getRandomValues(new Uint8Array(32));
    expect(
      await openPrfAndCode({
        prfOutput: wrongPrf,
        code: "87654321",
        envelope: env,
      }),
    ).toBeNull();
  });
});

describe("KEYS-D PIN KDF floors", () => {
  it("matches vault PIN floor and ceiling", () => {
    expect(DURESS_PIN_PBKDF2_ITERATIONS).toBe(PIN_PBKDF2_ITERATIONS);
    expect(DURESS_PIN_PBKDF2_ITERATIONS).toBe(1_200_000);
    expect(DURESS_PIN_PBKDF2_ITERATIONS_MAX).toBe(MAX_PBKDF2_ITERATIONS);
  });

  it("rejects short/non-digit codes", () => {
    expect(() => assertDuressCodeLength("1234567")).toThrow(DuressKdfError);
    expect(() => assertDuressCodeLength("abcdefgh")).toThrow(DuressKdfError);
    assertDuressCodeLength("01234567");
  });

  it("stays capped at 12 digits while the vault PIN ceiling is higher", () => {
    expect(DURESS_PIN_MAX).toBe(12);
    assertDuressCodeLength("012345678901");
    expect(() => assertDuressCodeLength("0123456789012")).toThrow(
      DuressKdfError,
    );
  });

  it("rejects malicious KDF metadata before derive", () => {
    expect(() => assertDuressKdfIterations(600_000)).toThrow(/below PIN floor/);
    expect(() => assertDuressKdfIterations(MAX_PBKDF2_ITERATIONS + 1)).toThrow(
      /unbounded/,
    );
    expect(() =>
      assertDuressKdfParams({
        iterations: DURESS_PIN_PBKDF2_ITERATIONS,
        saltB64: btoa("short"),
      }),
    ).toThrow(/wrong size/);
  });
});

describe("KEYS-A compartment topology", () => {
  it("rejects shared-root isolation claims", () => {
    const topology = sharedAndIndependent("c-ind", true);
    expect(() => assertIndependentIsolation(topology, ["c-shared"])).toThrow(
      /independent_keys_required/,
    );
    assertIndependentIsolation(topology, ["c-ind"]);
    expect(listIndependentCompartmentRefs(topology)).toEqual(["c-ind"]);
  });

  it("allows activation bootstrap only for independent keys (KEYS-B)", () => {
    const { node } = createIndependentNode({
      compartmentRef: "c1",
      keyEpoch: 2,
    });
    const topology: CompartmentTopology = {
      vaultRef: "v1",
      nodes: [
        node,
        createSharedRootNode({
          compartmentRef: "c2",
          sharedRootRef: "root",
          keyEpoch: 2,
        }),
      ],
    };
    expect(canBootstrapActivationWithoutProtectedRoot(topology, ["c1"])).toBe(
      true,
    );
    expect(
      canBootstrapActivationWithoutProtectedRoot(topology, ["c1", "c2"]),
    ).toBe(false);
  });

  it("mints distinct independent keys", () => {
    const a = createIndependentNode({ compartmentRef: "a", keyEpoch: 1 });
    const b = createIndependentNode({ compartmentRef: "b", keyEpoch: 1 });
    expect(a.rootKey.length).toBe(32);
    expect([...a.rootKey]).not.toEqual([...b.rootKey]);
  });
});

describe("KEYS-A/C wrapper inventory", () => {
  it("never claims isolation for shared-root wrappers", () => {
    for (const entry of Object.values(WRAPPER_CATALOG)) {
      expect(entry.independentCompartment).toBe(false);
      expect(entry.admitsProtectedRootAlone).toBe(true);
    }
  });

  it("inventories enrolled wrappers from vault signals", () => {
    const rows = inventoryFromVaultSignals({
      hasPasswordWrap: true,
      hasPin: true,
      hasPasskeyPrf: true,
      hasAgeRecipient: true,
      hasRecoveryKey: true,
      hasSops: true,
      hasCloudEnvelope: true,
      hasLegacyWrap: true,
    });
    expect(rows.map((r) => r.kind).sort()).toEqual(
      [
        "age",
        "cloud_envelope",
        "legacy_wrap",
        "password",
        "pin",
        "recovery_key",
        "sops",
        "webauthn_prf",
      ].sort(),
    );
  });

  it("discloses surviving alternate wrappers for two-input claims", () => {
    const enrolled = ["password", "pin", "webauthn_prf"] as const;
    const warnings = survivingAlternateWrappers(enrolled, {
      twoInputRequired: true,
      holdActive: false,
    });
    expect(warnings.length).toBe(3);
    expect(() =>
      assertNoSilentBypass(enrolled, {
        twoInputRequired: true,
        holdActive: false,
      }),
    ).toThrow(/alternate_unlock_bypass/);
    expect(
      survivingAlternateWrappers(enrolled, {
        twoInputRequired: false,
        holdActive: false,
      }),
    ).toEqual([]);
  });

  it("dedupes inventoryWrappers", () => {
    expect(inventoryWrappers(["pin", "pin", "age"])).toHaveLength(2);
  });
});
