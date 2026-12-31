import { createHash } from "node:crypto";
import { overlapCast } from "@opensesame/os-domain";
import { expect } from "vitest";
import type { ControlPlaneConfig } from "../config.js";
import type { ProtocolFeatures } from "../config-protocol-features.js";
import {
  type ControlPlane,
  type CreateControlPlaneOptions,
  createControlPlane,
} from "../create-app.js";

export type App = ControlPlane["app"];
export type Ctx = ControlPlane["ctx"];

export function protocolFeatures(
  overrides: Partial<ProtocolFeatures> = {},
): ProtocolFeatures {
  return {
    oid4vp: false,
    oid4vci: false,
    fedcm: false,
    digitalCredentialsApi: false,
    openidFederation: false,
    sdJwtVc: false,
    tokenStatusList: false,
    presentationAgentIntents: false,
    ...overrides,
  };
}

export function createTestControlPlane(
  options: Pick<
    CreateControlPlaneOptions,
    "clock" | "repos" | "projectStores"
  > = {},
) {
  return createControlPlane({
    config: {
      port: 0,
      publicUrl: "http://127.0.0.1:8788",
      issuer: "http://127.0.0.1:8788",
    },
    ...options,
  });
}

export async function provisional(app: App) {
  const res = await app.request("/v1/principals/provisional", {
    method: "POST",
  });
  expect(res.status).toBe(201);
  return overlapCast(await res.json());
}

export function prodBase(): ControlPlaneConfig {
  return {
    host: "127.0.0.1",
    port: 8788,
    publicUrl: "https://id.example",
    issuer: "https://id.example",
    claimPepper: "unique-test-only-claim-pepper-at-least-32-characters",
    databaseUrl: "postgres://test@127.0.0.1/test",
    provisionalCookieName: "os_provisional",
    provisionalTtlMs: 86_400_000,
    logLevel: "info",
    allowPrincipalBearer: false,
    allowDevDefaults: false,
    bootstrapPersonalOrganization: false,
    isProduction: true,
    corsOrigins: ["https://app.example"],
    hostApiUrl: "https://host.example",
    operatorToken: "operator-secret",
    mappingResolveToken: "mapping-resolve-secret",
    trustedUpstreamIssuers: ["https://issuer.example"],
    protocolFeatures: protocolFeatures(),
    transport: { mappingAuth: "shared_secret", mappingAuthExplicit: false },
    interactionAutoContinue: true,
    providers: [],
    notifications: {
      availableChannels: ["in_app"],
      directApprovalChannels: [],
      directDenialChannels: [],
      pushPublicKey: "",
      slackSigningSecret: "",
      telegramSecretToken: "",
      allowSelfAssertedBindings: false,
    },
    agentAuth: {
      enabled: true,
      anonymousEnabled: true,
      serviceAuthEnabled: true,
      providerAssertionEnabled: false,
      eventsEnabled: false,
      registrationTtlMs: 86_400_000,
      claimAttemptTtlMs: 600_000,
      assertionTtlMs: 3_600_000,
      accessTokenTtlMs: 3_600_000,
      pollIntervalSeconds: 5,
      maxUserCodeAttempts: 5,
      maxLiveAnonymous: 1024,
      preClaimScopes: ["resource:read"],
      postClaimScopes: ["resource:read"],
      resourceScopes: ["resource:read"],
      trustedProviders: [],
    },
  };
}

export async function mintBound(
  proof: string,
  options: Pick<CreateControlPlaneOptions, "repos"> = {},
) {
  const { app, ctx } = createControlPlane({
    ...options,
    config: {
      port: 0,
      publicUrl: "http://localhost",
      issuer: "http://localhost",
    },
  });
  const minted = await app.request("/v1/bound/session-mint", {
    method: "POST",
    headers: { origin: "http://localhost", "content-type": "application/json" },
    body: JSON.stringify({
      restoreProofHash: createHash("sha256").update(proof).digest("hex"),
    }),
  });
  const {
    sessionId,
    principalId,
  }: {
    sessionId: string;
    principalId: string;
  } = overlapCast(await minted.json());
  const exit = (secret = proof, origin = "http://localhost") =>
    app.request("/v1/bound/proof-sign-out", {
      method: "POST",
      headers: {
        origin,
        "x-opensesame-revoke-session": sessionId,
        "x-opensesame-revoke-secret": secret,
        "x-opensesame-revoke-principal": principalId,
      },
    });
  return { app, ctx, sessionId, principalId, exit, minted };
}
