import { describe, expect, it } from "vitest";
import { deviceIdentitySeams } from "./device-identity.js";
import {
  adapterProductionEnabled,
  temporaryCardIssuanceAvailable,
} from "./wallet-activation.js";
import {
  WalletRegistrationUnavailable,
  listWalletRegistrations,
} from "./wallet-registration.js";

describe("wallet activation flags", () => {
  it("cannot promote local_execution_verified or blocked adapters via config/UI", () => {
    for (const evidenceStatus of [
      "local_execution_verified",
      "blocked",
      "target_deployment_verified",
    ] as const) {
      expect(
        adapterProductionEnabled({
          evidenceStatus,
          configFlag: true,
          uiToggle: true,
        }),
        evidenceStatus,
      ).toBe(false);
    }
  });

  it("cannot unlock temporary-card issuance with a boolean", () => {
    expect(
      temporaryCardIssuanceAvailable({
        issuerAdapterReady: true,
        configUnlock: true,
      }),
    ).toBe(false);
  });
});

describe("wallet-registration client", () => {
  const original = deviceIdentitySeams.remoteIdentityApi;
  it("refuses without an Identity API (local authority preserved)", async ({
    onTestFinished,
  }) => {
    onTestFinished(() => {
      deviceIdentitySeams.remoteIdentityApi = original;
    });
    deviceIdentitySeams.remoteIdentityApi = () => "";
    await expect(listWalletRegistrations()).rejects.toBeInstanceOf(
      WalletRegistrationUnavailable,
    );
  });
});
