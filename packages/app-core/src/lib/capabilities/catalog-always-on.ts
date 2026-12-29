/**
 * Descriptors whose code arrives as a module after boot.
 *
 * `alwaysOn` is core tier: every plan carries it and Settings offers no
 * switch (import formats, key protectors, ceremonies, the activity trail,
 * guided help). `optional` is off until its feature switch is on
 * (Connections, Access, Identity, passkey and certificate records —
 * ADR 0153).
 */

import { type AuthoredDescriptor, alwaysOn, optional } from "./descriptor.js";

const IDENTITY_API_EGRESS = {
  class: "external-service",
  purpose: "the configured Identity API",
  automatic: false,
} as const;

export const LINEAR_API_PURPOSE =
  "Linear provider authorization and GraphQL operations";
export const NATIVE_PROVIDER_PURPOSE =
  "Native provider authorization, verification and documented API or MCP operations";

export const ALWAYS_ON_DESCRIPTORS: readonly AuthoredDescriptor[] = [
  optional(
    "vault.passkey-records",
    "Passkey records",
    "Save and manage passkeys in your vault.",
    {
      browserPermissions: ["webauthn"],
      keyAccess: "item-plaintext",
      itemKinds: ["passkey"],
    },
  ),
  optional(
    "vault.certificate-records",
    "Certificate records",
    "Keep X.509 certificates as vault items and issue self-signed ones locally with WebCrypto.",
    {
      keyAccess: "item-plaintext",
      itemKinds: ["certificate"],
    },
  ),
  alwaysOn(
    "vault.interop-formats",
    "Import and export formats",
    "Import other managers' exports (KDBX, CXF, CSV, ZIP, browser and manager formats), an encrypted backup or a sealed-store path manifest from the vault's Import key.",
    {
      operationIds: ["vault.import", "vault.store_manifest.import"],
      // KDBX key derivation runs Argon2 in Wasm on large files.
      environments: ["document", "dedicated-worker"],
      keyAccess: "item-plaintext",
    },
  ),
  alwaysOn(
    "backup.cloud-secrets",
    "Cloud key services",
    "Wrap the vault key with AWS KMS, Google Cloud KMS or age recipients, and read or write SOPS documents.",
    {
      egress: [
        {
          class: "external-service",
          purpose:
            "the AWS KMS or Google Cloud KMS endpoint a person configured, or the cloud key a SOPS document names and they approved",
          automatic: false,
        },
      ],
      browserPermissions: ["webauthn"],
      keyAccess: "protector-wrap",
      offlineLimits:
        "age protectors work offline; a cloud KMS protector needs its endpoint to unwrap.",
    },
  ),
  optional(
    "connectors.external",
    "External connectors",
    "The Connections section and Access › Connectors: the embedded catalogue, Vercel Connect sessions, the GitHub App, and a Nango-compatible directory read by reference.",
    {
      operationIds: [
        "connections.create",
        "connections.credential.set",
        "connections.inspect",
        "connections.list",
        "connections.remove",
        "connectors.bind",
        "connectors.connect.authorize_user",
        "connectors.connect.configure",
        "connectors.connect.token_check",
        "connectors.directory.sync",
        "integrations.read",
        "models.keys.exchange",
        "models.keys.invoke",
        "models.keys.mint",
        "models.keys.read",
        "models.keys.revoke",
        "providers.list",
      ],
      egress: [
        {
          class: "external-service",
          purpose: LINEAR_API_PURPOSE,
          automatic: false,
        },
        {
          class: "external-service",
          purpose: NATIVE_PROVIDER_PURPOSE,
          automatic: false,
        },
        {
          class: "external-service",
          purpose:
            "the Vercel Connect relay, the GitHub App relay and a Nango-compatible connector directory",
          automatic: false,
        },
        {
          class: "user-mediated-navigation",
          purpose: "OAuth authorization at the provider a person chose",
          automatic: false,
        },
      ],
      browserPermissions: ["clipboard-write"],
      keyAccess: "provider-bearer",
      requiresService: true,
      offlineLimits:
        "The embedded catalogue stays browsable; live connections and the directory need their relays.",
    },
  ),
  optional(
    "access.authority",
    "Access authority",
    "The Access section: local grants, requests and the requests addressed to your Identity session, sessions, resources and policies, receipts, browser pairing and transport status.",
    {
      operationIds: [
        "agent_identities.read",
        "authority.portal.templates.manage",
        "authority.portal.templates.read",
        "browser.grant.renew",
        "browser.identity.authenticate",
        "browser.pairing.begin",
        "delegations.claim",
        "host.health.pages",
        "host.whoami",
        "identity.approval.requests",
        "identity.local.access.manage",
        "identity.local.policy.manage",
        "identity.local.requests.manage",
        "identity.local.receipts.read",
        "receipts.read",
        "shared_sessions.join_request",
      ],
      egress: [
        {
          class: "external-service",
          purpose:
            "the configured Host API and Identity API, or the endpoint a join ceremony names",
          automatic: false,
        },
        {
          class: "peer-or-local-network",
          purpose:
            "a Host or daemon on the local network or tailnet during browser pairing",
          automatic: false,
        },
      ],
      browserPermissions: ["webauthn"],
      offlineLimits:
        "Local requests, permissions and rules work offline. Connect to your server for sessions, delegated access and receipts.",
    },
  ),
  optional(
    "identity.federation",
    "Operator identity providers",
    "Choose how to sign in and manage your account’s passkeys and authenticator app in Settings › Security.",
    {
      operationIds: [
        "identity.account_factors.list",
        "identity.account_factors.enroll",
        "identity.account_factors.remove",
      ],
      egress: [
        IDENTITY_API_EGRESS,
        {
          class: "user-mediated-navigation",
          purpose: "the OpenID redirect to a provider a person pressed",
          automatic: false,
        },
      ],
      requiresService: true,
      offlineLimits:
        "Provider sign-in needs the Identity API and the provider.",
    },
  ),
  alwaysOn(
    "identity.ceremonies",
    "Ceremonies",
    "The routes a link opens on this origin (ADR 0140): device sign-in approval at /device and the older links to it; claims and drops at /claim; a cross-device approval at /i/<ref> and a request review at /approve/<ref>, each decided with a passkey touch; the app hand-off at /invoke/<kind>; /guest and /delegate (the guest road, a Join invite). They open before unlock and never read the vault.",
    {
      operationIds: [
        "identity.device.approve",
        "identity.claim.accept",
        "identity.drop.open",
        "identity.interaction.approve",
        "identity.interaction.deny",
        "identity.approval.activation",
        "identity.approval.comparison",
        "identity.approval.report",
        "identity.authenticator.invoke",
      ],
      egress: [IDENTITY_API_EGRESS],
      browserPermissions: ["webauthn"],
      requiresService: true,
      offlineLimits:
        "Review links offline. Connect to approve a device or request, accept a shared item or open a delivery.",
    },
  ),
  optional(
    "identity.ambient-sso",
    "Ambient single sign-on",
    "Silent sign-in on boot through Microsoft Entra or another configured provider, with the MSAL redirect bridge page.",
    {
      dependencies: ["identity.federation"],
      egress: [
        {
          class: "external-service",
          purpose:
            "Microsoft Entra or the configured OpenID provider, for a silent token on boot",
          automatic: true,
        },
      ],
      requiresService: true,
      requiresDocumentReload: true,
      offlineLimits:
        "Silent sign-in is skipped offline; the saved session is used.",
    },
  ),
  alwaysOn(
    "activity.log",
    "Activity log",
    "The durable, sealed trail of consequential events and the Activity section that lists it.",
    {
      keyAccess: "item-plaintext",
    },
  ),
  alwaysOn(
    "support.guided-help",
    "Guided help",
    "The support panel, help topics and Driver.js guides that point at authored targets and never act.",
    {
      operationIds: ["client.support", "client.tutorial"],
    },
  ),
];
