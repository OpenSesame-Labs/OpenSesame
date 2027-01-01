import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  GOOGLE_WALLET_ENV,
  type GoogleWalletEnabled,
  parseGoogleWalletConfig,
} from "./config.js";
import {
  type RotatingBarcodeSeed,
  WalletLauncherError,
  assertLauncherPublicSafe,
  buildLauncherProvisioningObject,
  buildLauncherPublicObject,
  launcherObjectId,
  launcherUrl,
} from "./registration.js";

import {
  InMemoryWalletRegistrationStore,
  WalletRegistrationConflictError,
} from "./registry.js";

const { privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});

const ISSUER_ID = "3388000000022125777";
const BASE_URL = "https://interactions.example.test";

function config(): GoogleWalletEnabled {
  const parsed = parseGoogleWalletConfig({
    [GOOGLE_WALLET_ENV.issuerId]: ISSUER_ID,
    [GOOGLE_WALLET_ENV.classId]: "interaction",
    [GOOGLE_WALLET_ENV.serviceAccountEmail]:
      "wallet@opensesame-test.iam.gserviceaccount.com",
    [GOOGLE_WALLET_ENV.serviceAccountKeyPem]: privateKey,
    [GOOGLE_WALLET_ENV.publicBaseUrl]: BASE_URL,
    [GOOGLE_WALLET_ENV.origins]: BASE_URL,
  });
  if (!parsed.enabled) throw new Error("test configuration is not enabled");
  return parsed;
}

const SEED: RotatingBarcodeSeed = {
  key: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP",
  valueLength: 6,
};

function launcherInput(header = "Tyler's laptop") {
  return { registrationId: "dev-laptop", header };
}

describe("launcherUrl — bound to the deployment origin", () => {
  it("builds a /w/ launcher URL under the configured base", () => {
    expect(launcherUrl(config(), "dev-laptop")).toBe(
      `${BASE_URL}/w/dev-laptop`,
    );
  });

  it("refuses a registration id that is not path-and-id safe", () => {
    expect(() => launcherUrl(config(), "not/allowed")).toThrow(
      WalletLauncherError,
    );
    expect(() => launcherUrl(config(), "")).toThrow(WalletLauncherError);
  });
});

describe("launcherObjectId — derived and stable", () => {
  it("is issuer-prefixed, marked, and stable per registration", () => {
    const first = launcherObjectId(config(), "dev-laptop");
    const again = launcherObjectId(config(), "dev-laptop");
    const other = launcherObjectId(config(), "work-phone");
    expect(first.startsWith(`${ISSUER_ID}.l_`)).toBe(true);
    expect(first).toBe(again);
    expect(other).not.toBe(first);
    // The registration id is not spelled out in the id it produces.
    expect(first).not.toContain("dev-laptop");
  });
});

describe("the public launcher object — persistent, no seed (T-26/T-28)", () => {
  it("carries a static launcher barcode and no expiry interval", () => {
    const object = buildLauncherPublicObject(config(), launcherInput());
    expect(object.barcode).toEqual({
      type: "QR_CODE",
      value: `${BASE_URL}/w/dev-laptop`,
    });
    // Persistent: a launcher does not lapse on its own, so no validTimeInterval.
    expect(object).not.toHaveProperty("validTimeInterval");
    // No field a seed could ride.
    expect(object).not.toHaveProperty("rotatingBarcode");
    expect(object.cardTitle.defaultValue.value).toBe("OpenSesame");
    expect(object.header.defaultValue.value).toBe("Tyler's laptop");
  });

  it("omits the subheader when there is nothing to say", () => {
    const object = buildLauncherPublicObject(config(), launcherInput());
    expect(object).not.toHaveProperty("subheader");
  });

  it("refuses an empty header", () => {
    expect(() =>
      buildLauncherPublicObject(config(), launcherInput("   ")),
    ).toThrow(WalletLauncherError);
  });
});

describe("the provisioning object — the only home of a seed (T-28)", () => {
  it("adds a rotating barcode with the seed under totpDetails", () => {
    const object = buildLauncherProvisioningObject(
      config(),
      launcherInput(),
      SEED,
    );
    expect(object.rotatingBarcode?.totpDetails.parameters).toEqual([
      { key: SEED.key, valueLength: 6 },
    ]);
    expect(object.rotatingBarcode?.type).toBe("TOTP");
  });

  it("is byte-identical to the public object when no seed is given", () => {
    const input = launcherInput();
    expect(buildLauncherProvisioningObject(config(), input)).toEqual(
      buildLauncherPublicObject(config(), input),
    );
  });
});

describe("assertLauncherPublicSafe — the seed can never reach a JWT (T-27)", () => {
  it("passes a genuine public object", () => {
    const object = buildLauncherPublicObject(config(), launcherInput());
    expect(() => assertLauncherPublicSafe(object)).not.toThrow();
  });

  it("refuses a public object that grew a rotating barcode", () => {
    // A widening cast or a stray spread is the mistake this guards. The
    // provisioning object has the seed; feeding it to the JWT path must fail.
    const provisioning = buildLauncherProvisioningObject(
      config(),
      launcherInput(),
      SEED,
    );
    expect(() => assertLauncherPublicSafe(provisioning)).toThrow(
      WalletLauncherError,
    );
  });

  it("refuses a header carrying a display-shaped secret through the inherited gate", () => {
    // buildLauncherPublicObject screens on the way out, so this refuses before
    // it ever returns an object.
    expect(() =>
      buildLauncherPublicObject(
        config(),
        launcherInput("Bearer ya29.a0AfB_byC9x1QzP"),
      ),
    ).toThrow();
  });
});

const NOW = new Date("2026-08-31T12:00:00.000Z");
const INPUT = {
  registrationId: "dev-laptop",
  ownerPrincipalId: "prn_alice",
  passId: "3388000000022125777.l_abc",
};

async function registered() {
  const store = new InMemoryWalletRegistrationStore(() => NOW);
  const row = await store.create(INPUT);
  return { store, row };
}

describe("InMemoryWalletRegistrationStore", () => {
  it("records a registration as active", async () => {
    const { store, row } = await registered();
    expect(row.state).toBe("active");
    expect(row.createdAt).toEqual(NOW);
    expect(row).not.toHaveProperty("disabledAt");
    expect(await store.get("dev-laptop")).toMatchObject({ state: "active" });
  });

  it("refuses a duplicate registration id", async () => {
    const { store } = await registered();
    await expect(store.create(INPUT)).rejects.toBeInstanceOf(
      WalletRegistrationConflictError,
    );
  });

  it("scopes list to the owner", async () => {
    const { store } = await registered();
    await store.create({
      registrationId: "work-phone",
      ownerPrincipalId: "prn_bob",
      passId: "3388000000022125777.l_def",
    });
    const alice = await store.list("prn_alice");
    expect(alice).toHaveLength(1);
    expect(alice[0]?.registrationId).toBe("dev-laptop");
  });

  it("disables locally, and disablement stands on its own (T-29)", async () => {
    const { store } = await registered();
    const disabled = await store.disable("dev-laptop");
    // The store is the source of truth: no Google call is involved in turning
    // a launcher off, so this succeeds regardless of vendor reachability.
    expect(disabled?.state).toBe("disabled");
    expect(disabled?.disabledAt).toEqual(NOW);
    expect(await store.get("dev-laptop")).toMatchObject({ state: "disabled" });
  });

  it("is idempotent on disable and truthful on an unknown id", async () => {
    const { store } = await registered();
    await store.disable("dev-laptop");
    expect(await store.disable("dev-laptop")).toMatchObject({
      state: "disabled",
    });
    // A launcher nobody registered cannot be reported as turned off.
    expect(await store.disable("never-existed")).toBeNull();
  });
});
