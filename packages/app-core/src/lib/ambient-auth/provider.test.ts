import { afterEach, describe, expect, it } from "vitest";
import { resolveAmbientAuthPolicy } from "./policy.js";
import {
  capabilitiesForProtocol,
  domainOnlyBrokerHint,
  normalizePrompt,
  protocolForIssuer,
  providerConnectionKey,
  supportsCapability,
} from "./provider.js";
import {
  applyDeployedAmbientPolicy,
  deployedAmbientPolicy,
  deployedAmbientProviders,
  resetDeployedAmbientPolicy,
} from "./runtime.js";

describe("provider capabilities", () => {
  it("PROVIDER-SHOO: automatic acquisition is unsupported", () => {
    for (const transport of ["silent-redirect", "silent-iframe"] as const) {
      expect(
        supportsCapability(
          { capabilities: capabilitiesForProtocol("shoo") },
          transport,
        ),
      ).toBe(false);
    }
    const prompt = normalizePrompt({
      intent: {
        kind: "ambient",
        policyRevision: "r",
        selectedProviderKey: "shoo|https://shoo.dev|origin:x|",
      },
      protocol: "shoo",
    });
    expect(prompt).toEqual({ ok: false, reason: "unsupported" });
  });

  it("never combines none with login", () => {
    const ambient = normalizePrompt({
      intent: {
        kind: "ambient",
        policyRevision: "r",
        selectedProviderKey: "k",
      },
      transport: "silent-redirect",
      protocol: "oidc",
    });
    expect(ambient).toEqual({ ok: true, prompt: { prompt: "none" } });
    const reauth = normalizePrompt({
      intent: {
        kind: "reauthenticate",
        expectedAccountKey: "a",
        reason: "step-up",
      },
      protocol: "oidc",
    });
    expect(reauth).toEqual({ ok: true, prompt: { prompt: "login" } });
    const select = normalizePrompt({
      intent: { kind: "switch-account" },
      protocol: "oidc",
    });
    expect(select).toEqual({ ok: true, prompt: { prompt: "select_account" } });
  });

  it("keeps loginHint domain-only", () => {
    expect(domainOnlyBrokerHint("contoso.com")).toBe("contoso.com");
    expect(domainOnlyBrokerHint("pat@contoso.com")).toBeUndefined();
    expect(domainOnlyBrokerHint("not a domain")).toBeUndefined();
  });

  it("does not infer FedCM from Google branding", () => {
    expect(protocolForIssuer("https://accounts.google.com", "google")).toBe(
      "oidc",
    );
    expect(capabilitiesForProtocol("oidc")).not.toContain("fedcm-auto");
  });
});

describe("deployed ambient runtime", () => {
  const issuer =
    "https://login.microsoftonline.com/aaaabbbb-cccc-dddd-eeee-ffffffffffff/v2.0";
  const clientId = "public-client";

  afterEach(() => {
    resetDeployedAmbientPolicy();
  });

  it("POL-ENTERPRISE: same-origin config supplies the provider allowlist", () => {
    applyDeployedAmbientPolicy({
      schemaVersion: 1,
      mode: "deployment-selected",
      selectedProviderKey: providerConnectionKey({
        protocol: "entra",
        issuer,
        clientId,
      }),
      allowedTransport: "silent-redirect",
      providers: [
        { providerId: "microsoft", issuer, clientId, label: "Contoso" },
      ],
    });
    const decision = resolveAmbientAuthPolicy({
      runtime: deployedAmbientPolicy(),
      operatorProviders: deployedAmbientProviders(),
    });
    expect(decision.eligible).toBe(true);
    expect(decision.connection?.displayName).toBe("Contoso");
  });

  it("POL-INJECT: incomplete provider records do not become trusted", () => {
    applyDeployedAmbientPolicy({
      schemaVersion: 1,
      mode: "deployment-selected",
      providers: [{ issuer: "https://attacker.example" }],
    });
    expect(deployedAmbientProviders()).toEqual([]);
  });
});
