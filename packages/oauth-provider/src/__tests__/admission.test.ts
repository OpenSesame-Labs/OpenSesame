import { overlapCast } from "@opensesame/os-domain";
import { describe, expect, it } from "vitest";
import {
  ClientAdmissionError,
  createClientAdmissionPolicy,
  defaultAdmissionFromEnv,
} from "../clients/admission.js";
import { createOpenSesameProvider } from "../create-provider.js";
import type { ClientAdmissionMode, OAuthClientRecord } from "../types.js";

const modes = (enabled: boolean) => ({
  originClientsEnabled: enabled,
  dcrEnabled: enabled,
  cimdEnabled: enabled,
});
const flags = modes(true);

const activeClient: OAuthClientRecord = {
  id: "client-1",
  admissionMode: "pre_registered",
  displayName: "Client One",
  redirectUris: ["https://app.example/cb"],
  sectorIdentifier: "app.example",
  grantTypes: ["authorization_code"],
  responseTypes: ["code"],
  tokenEndpointAuthMethod: "none",
  allowedScopes: ["openid"],
  allowedResources: [],
  state: "active",
};

function assertModes(
  policy: ReturnType<typeof createClientAdmissionPolicy>,
  enabled: boolean,
) {
  expect(policy.isModeEnabled("pre_registered")).toBe(true);
  for (const mode of [
    "origin_profile",
    "dynamic_registration",
    "client_metadata_document",
  ] as const)
    expect(policy.isModeEnabled(mode)).toBe(enabled);
}

describe("client admission policy", () => {
  it("rejects suspended and revoked clients before any mode checks", () => {
    const policy = createClientAdmissionPolicy(flags);
    for (const state of ["suspended", "revoked"] as const) {
      try {
        policy.assertAdmissible({ ...activeClient, state });
        expect.unreachable("must throw");
      } catch (err) {
        expect(err).toBeInstanceOf(ClientAdmissionError);
        expect(overlapCast(err).code).toBe("client_inactive");
        expect(overlapCast(err).name).toBe("ClientAdmissionError");
        expect(overlapCast(err).message).toContain(state);
      }
    }
  });

  it("rejects clients whose admission mode is disabled", () => {
    const policy = createClientAdmissionPolicy(modes(false));
    try {
      policy.assertAdmissible({
        ...activeClient,
        admissionMode: "dynamic_registration",
      });
      expect.unreachable("must throw");
    } catch (err) {
      expect(overlapCast(err).code).toBe("admission_mode_disabled");
    }
  });

  it("enables each mode only under its own flag", () => {
    const all = createClientAdmissionPolicy(flags);
    assertModes(all, true);
  });

  it("returns the input for unknown modes at runtime", () => {
    const policy = createClientAdmissionPolicy(flags);
    const bogus: ClientAdmissionMode = overlapCast("not_a_mode");
    expect(policy.isModeEnabled(bogus)).toBe("not_a_mode");
  });

  it("requires origin-profile clients to declare an origin", () => {
    const policy = createClientAdmissionPolicy(flags);
    try {
      policy.assertAdmissible({
        ...activeClient,
        admissionMode: "origin_profile",
      });
      expect.unreachable("must throw");
    } catch (err) {
      expect(overlapCast(err).code).toBe("origin_required");
    }
  });

  it("rejects every forbidden origin scope", () => {
    const policy = createClientAdmissionPolicy(flags);
    for (const scope of ["offline_access", "admin", "opensesame.admin"]) {
      expect(() => policy.assertOriginScopes([scope]), scope).toThrow(
        ClientAdmissionError,
      );
    }
    expect(() =>
      policy.assertOriginScopes(["openid", "profile"]),
    ).not.toThrow();
  });

  it("builds a default policy from the provider env", () => {
    const policy = defaultAdmissionFromEnv({
      ...modes(false),
      issuer: "https://id.example.test",
      allowedResources: [],
      isProduction: false,
    });
    expect(policy.isModeEnabled("pre_registered")).toBe(true);
    expect(policy.isModeEnabled("dynamic_registration")).toBe(false);
  });
});

const baseClient: OAuthClientRecord = {
  ...activeClient,
  id: "origin-app",
  admissionMode: "origin_profile",
  displayName: "Origin App",
  sectorIdentifier: "https://app.example",
  origin: "https://app.example",
};

describe("origin client restrictions", () => {
  it("rejects origin_profile when OPENSESAME_ORIGIN_CLIENTS_ENABLED is off", () => {
    const policy = createClientAdmissionPolicy(modes(false));
    assertModes(policy, false);
    expect(() => policy.assertAdmissible(baseClient)).toThrow(
      ClientAdmissionError,
    );
  });

  it("allows origin_profile when enabled but forbids offline_access and client_credentials", () => {
    const policy = createClientAdmissionPolicy({
      ...modes(false),
      originClientsEnabled: true,
    });
    expect(() => policy.assertAdmissible(baseClient)).not.toThrow();

    expect(() =>
      policy.assertAdmissible({
        ...baseClient,
        allowedScopes: ["openid", "offline_access"],
      }),
    ).toThrow(/offline_access/);

    expect(() =>
      policy.assertAdmissible({
        ...baseClient,
        grantTypes: ["authorization_code", "client_credentials"],
      }),
    ).toThrow(/client_credentials/);
  });

  it("keeps DCR disabled in provider config by default", () => {
    const bundle = createOpenSesameProvider({
      issuer: "http://127.0.0.1:3999",
      processEnv: {},
    });
    expect(bundle.env.dcrEnabled).toBe(false);
    expect(bundle.env.cimdEnabled).toBe(false);
    expect(bundle.env.originClientsEnabled).toBe(false);
    expect(bundle.configuration.features).toMatchObject({
      registration: { enabled: false },
    });
  });
});
