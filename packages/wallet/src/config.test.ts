import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  GOOGLE_WALLET_ENV,
  WalletConfigError,
  type WalletEnvSource,
  parseGoogleWalletConfig,
} from "./config.js";

import { createWalletProvider } from "./index.js";
import { NullWalletProvider, WalletNotConfiguredError } from "./provider.js";

/**
 * A throwaway keypair, generated here. The suite never touches a real Google
 * service account: a committed key would be a published key, and a test that
 * needed live credentials would be a test nobody runs.
 */
const { privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});

const COMPLETE_ENV = {
  [GOOGLE_WALLET_ENV.issuerId]: "3388000000022125777",
  [GOOGLE_WALLET_ENV.classId]: "interaction",
  [GOOGLE_WALLET_ENV.serviceAccountEmail]:
    "wallet@opensesame-test.iam.gserviceaccount.com",
  [GOOGLE_WALLET_ENV.serviceAccountKeyPem]: privateKey,
  [GOOGLE_WALLET_ENV.publicBaseUrl]: "https://interactions.example.test",
  [GOOGLE_WALLET_ENV.origins]: "https://interactions.example.test",
};

function envWith(overrides: WalletEnvSource): WalletEnvSource {
  return { ...COMPLETE_ENV, ...overrides };
}

function envWithout(name: string): WalletEnvSource {
  return Object.fromEntries(
    Object.entries(COMPLETE_ENV).filter(([key]) => key !== name),
  );
}

function configError(env: WalletEnvSource): WalletConfigError {
  try {
    parseGoogleWalletConfig(env);
  } catch (error) {
    if (error instanceof WalletConfigError) return error;
    throw error;
  }
  throw new Error("expected the configuration to be rejected");
}

describe("parseGoogleWalletConfig — nothing configured", () => {
  it("is disabled on an empty environment", () => {
    expect(parseGoogleWalletConfig({})).toEqual({ enabled: false });
  });

  it("treats blank values as absent, not as a partial configuration", () => {
    const blanked = Object.fromEntries(
      Object.values(GOOGLE_WALLET_ENV).map((name) => [name, "   "]),
    );
    expect(parseGoogleWalletConfig(blanked)).toEqual({ enabled: false });
  });
});

describe("parseGoogleWalletConfig — partial configuration", () => {
  it("refuses every single-variable-missing combination", () => {
    for (const name of Object.values(GOOGLE_WALLET_ENV)) {
      const error = configError(envWithout(name));
      expect(error.variables).toContain(name);
      expect(error.message).toContain("partially configured");
    }
  });

  it("names every missing variable, not just the first", () => {
    const error = configError({
      [GOOGLE_WALLET_ENV.issuerId]: "3388000000022125777",
    });
    expect(error.variables).toEqual([
      GOOGLE_WALLET_ENV.classId,
      GOOGLE_WALLET_ENV.serviceAccountEmail,
      GOOGLE_WALLET_ENV.serviceAccountKeyPem,
      GOOGLE_WALLET_ENV.publicBaseUrl,
      GOOGLE_WALLET_ENV.origins,
    ]);
  });
});

describe("parseGoogleWalletConfig — a complete configuration", () => {
  it("qualifies a bare class suffix with the issuer id", () => {
    const config = parseGoogleWalletConfig(COMPLETE_ENV);
    expect(config.enabled).toBe(true);
    if (!config.enabled) return;
    expect(config.classId).toBe("3388000000022125777.interaction");
    expect(config.issuerId).toBe("3388000000022125777");
    expect(config.origins).toEqual(["https://interactions.example.test"]);
  });

  it("accepts an already-qualified class id", () => {
    const config = parseGoogleWalletConfig(
      envWith({
        [GOOGLE_WALLET_ENV.classId]: "3388000000022125777.interaction",
      }),
    );
    expect(config.enabled && config.classId).toBe(
      "3388000000022125777.interaction",
    );
  });

  it("refuses a class belonging to another issuer", () => {
    const error = configError(
      envWith({ [GOOGLE_WALLET_ENV.classId]: "9999999999999999.interaction" }),
    );
    expect(error.variables).toContain(GOOGLE_WALLET_ENV.classId);
  });

  it("accepts a PEM whose newlines survived as backslash-n", () => {
    const escaped = privateKey.replace(/\n/gu, "\\n");
    const config = parseGoogleWalletConfig(
      envWith({ [GOOGLE_WALLET_ENV.serviceAccountKeyPem]: escaped }),
    );
    expect(config.enabled && config.serviceAccountKeyPem).toBe(privateKey);
  });

  it("splits and normalizes a comma-separated origin list", () => {
    const config = parseGoogleWalletConfig(
      envWith({
        [GOOGLE_WALLET_ENV.origins]:
          "https://interactions.example.test , https://console.example.test",
      }),
    );
    expect(config.enabled && config.origins).toEqual([
      "https://interactions.example.test",
      "https://console.example.test",
    ]);
  });
});

describe("parseGoogleWalletConfig — malformed values", () => {
  const {
    issuerId,
    serviceAccountEmail,
    serviceAccountKeyPem,
    publicBaseUrl,
    origins,
  } = GOOGLE_WALLET_ENV;
  it.each([
    ["a non-numeric issuer id", issuerId, "issuer-one"],
    ["an address that is not an email", serviceAccountEmail, "not-an-address"],
    [
      "anything that is not a private key at all",
      serviceAccountKeyPem,
      "hunter2",
    ],
  ] as const)("refuses %s", (_, field, value) => {
    expect(configError(envWith({ [field]: value })).variables).toContain(field);
  });

  it("refuses a PKCS#1 key by name rather than failing inside JOSE", () => {
    const pkcs1 = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs1", format: "pem" },
    }).privateKey;
    const error = configError(
      envWith({ [GOOGLE_WALLET_ENV.serviceAccountKeyPem]: pkcs1 }),
    );
    expect(error.message).toContain("PKCS#1");
  });

  it.each([
    [
      "a plaintext public base URL",
      publicBaseUrl,
      "http://example.test",
      "https",
    ],
    [
      "a public base URL carrying credentials",
      publicBaseUrl,
      "https://user:pw@example.test",
      "credentials",
    ],
    [
      "a public base URL carrying a query string",
      publicBaseUrl,
      "https://example.test/?debug=1",
      "no query or fragment",
    ],
    [
      "an origin with a path, which Google would silently ignore",
      origins,
      "https://example.test/wallet",
      "bare origin",
    ],
    ["a plaintext origin", origins, "http://example.test", "https"],
  ] as const)("refuses %s", (_, field, value, message) => {
    expect(configError(envWith({ [field]: value })).message).toContain(message);
  });
});

const NO_CAPABILITIES = {
  provider: "none",
  available: false,
  issue: false,
  update: false,
  revoke: false,
  rotatingBarcode: false,
};
const INPUT = {
  interactionRef: "i_aW50X0FiQ2Q.Op9Xq2KfLmNb",
  interactionUrl:
    "https://interactions.example.test/i/i_aW50X0FiQ2Q.Op9Xq2KfLmNb",
  kind: "device_authorization",
  title: "Approve terminal login",
  expiresAt: new Date("2030-01-01T00:00:00.000Z"),
} as const;

describe("NullWalletProvider", () => {
  it("reports every capability as absent", () => {
    expect(new NullWalletProvider().capabilities()).toEqual(NO_CAPABILITIES);
  });

  it("refuses to issue rather than returning a link to nowhere", async () => {
    // The failure mode this exists to prevent: a null provider that returns a
    // plausible artifact, and a human who finds out it is fake by tapping it.
    await expect(new NullWalletProvider().issuePass()).rejects.toBeInstanceOf(
      WalletNotConfiguredError,
    );
  });

  it("refuses to update or revoke a pass that was never issued", async () => {
    const wallet = new NullWalletProvider();
    await expect(wallet.updatePass()).rejects.toBeInstanceOf(
      WalletNotConfiguredError,
    );
    await expect(wallet.revokePass()).rejects.toBeInstanceOf(
      WalletNotConfiguredError,
    );
  });

  it("names itself in the error, so a caller can say which wallet is off", async () => {
    await expect(new NullWalletProvider().issuePass()).rejects.toMatchObject({
      provider: "none",
    });
  });
});

describe("createWalletProvider", () => {
  it("yields NullWalletProvider semantics on an unconfigured environment", async () => {
    const wallet = createWalletProvider({});
    expect(wallet.capabilities()).toEqual(NO_CAPABILITIES);
    await expect(wallet.issuePass(INPUT)).rejects.toBeInstanceOf(
      WalletNotConfiguredError,
    );
  });

  it("yields the Google provider on a complete environment", () => {
    const wallet = createWalletProvider(envWith({}));
    expect(wallet.capabilities().provider).toBe("google");
    expect(wallet.capabilities().rotatingBarcode).toBe(false);
  });

  it("propagates a half-configured environment instead of falling back", () => {
    // Falling back to the null provider here would turn a misconfiguration
    // into a silently wallet-less deployment that nobody notices for weeks.
    expect(() =>
      createWalletProvider({
        [GOOGLE_WALLET_ENV.issuerId]: "3388000000022125777",
      }),
    ).toThrow(WalletConfigError);
  });
});
