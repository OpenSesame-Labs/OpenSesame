import { deviceIdentitySeams } from "@opensesame/app-core/lib/device-identity.js";
import { federationSeams } from "@opensesame/app-core/lib/federation.js";
import { identitySeams } from "@opensesame/app-core/lib/identity.js";
import { unlockMethodsSeams } from "@opensesame/app-core/lib/vault/unlock-methods.js";
import { cleanup, render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, vi } from "vitest";
import { vaultHooksSeams } from "../../../lib/vault/hooks.js";
import { UnlockMethodsPanel } from "../UnlockMethodsPanel.js";

export function installAccountPanel() {
  beforeEach(() => {
    const originals = [
      vaultHooksSeams,
      unlockMethodsSeams,
      deviceIdentitySeams,
      identitySeams,
      federationSeams,
    ].map((seam) => {
      const original = { ...seam };
      return () => Object.assign(seam, original);
    });
    const credentials = Object.getOwnPropertyDescriptor(
      navigator,
      "credentials",
    );
    const vault = { header: { wrap: {}, kdf: {}, unlocks: {} }, guest: false };
    Object.assign(vaultHooksSeams, {
      useVault: () => vault,
      useVaultStore: () => ({}),
    });
    Object.assign(unlockMethodsSeams, {
      listAvailableUnlockMethods: () => ["password"],
    });
    const issuerOrigin = "https://id.example";
    const session = {
      principalId: "prn_abcd",
      accessToken: "at",
      issuerOrigin,
    };
    deviceIdentitySeams.remoteIdentityApi = () => issuerOrigin;
    identitySeams.currentSession = () => session;
    identitySeams.identityBase = () => issuerOrigin;
    federationSeams.loadSession = () => null;
    return () => {
      cleanup();
      for (const restore of originals) restore();
      vi.unstubAllGlobals();
      if (credentials)
        Object.defineProperty(navigator, "credentials", credentials);
      else Reflect.deleteProperty(navigator, "credentials");
    };
  });
}

export function renderPanel() {
  return render(
    <MemoryRouter>
      <UnlockMethodsPanel />
    </MemoryRouter>,
  );
}

/** A browser whose platform authenticator answers an assertion. */
export function assertingBrowser() {
  const bytes = (n: number) => new Uint8Array([n]).buffer;
  Object.defineProperty(navigator, "credentials", {
    configurable: true,
    value: {
      get: async () => ({
        id: "cred-1",
        type: "public-key",
        rawId: bytes(1),
        response: {
          clientDataJSON: bytes(3),
          authenticatorData: bytes(4),
          signature: bytes(5),
        },
        getClientExtensionResults: () => ({}),
      }),
    },
  });
  vi.stubGlobal("PublicKeyCredential", function PublicKeyCredential() {});
}
