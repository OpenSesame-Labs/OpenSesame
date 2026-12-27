/**
 * Sections and their sub-panels.
 */

import { core, each, optional, shared } from "./classification-rule.js";

const CONNECTORS = "connectors.external";
const CLOUD = "backup.cloud-secrets";
const GIT = "backup.git-remote";
const LOCAL_IAM = "identity.local-iam";
const SETTINGS = "settings.core";

export const SECTION_RULES = [
  // --- vault -----------------------------------------------------------------
  core("src/sections/VaultSection", "vault.passwords", "vault section root"),
  core("src/sections/vault-section-model", "vault.passwords", "its view-model"),
  core(
    "src/sections/vault-share-text",
    "vault.passwords",
    "username line in one-time share text",
  ),
  core("src/sections/vault.css", "vault.passwords", "stylesheet"),
  core(
    "src/sections/vault/",
    "vault.passwords",
    "items, editor, detail, health, filters",
  ),
  ...each("src/sections/vault/", ["DropCeremony", "DropTtl"], (p) =>
    optional(p, "sharing.drops", "drop ceremonies"),
  ),
  optional(
    "src/sections/vault/DraftSuggestions",
    "support.local-ai",
    "draft labels from the on-device model",
  ),
  ...each(
    "src/sections/vault/",
    ["EnvironmentFields", "environment-item"],
    (p) =>
      optional(p, "vault.environments", "the Environment item's own fields"),
  ),
  optional(
    "src/sections/vault/import/",
    "vault.interop-formats",
    "the vault's Import key, its sheet and view-model",
  ),
  core(
    "src/sections/vault/ExportKey",
    "backup.local-encrypted",
    "the vault's Export key and encrypted-backup sheet",
  ),

  // --- connections -----------------------------------------------------------
  optional(
    "src/sections/ConnectionsSection",
    CONNECTORS,
    "connections section root",
  ),
  shared(
    "src/sections/connections",
    "stylesheet shared by Settings provider tiles and the Connections section",
  ),
  shared(
    "packages/app-core/src/sections/connections/path.ts",
    "pure connector ceremony paths shared with Settings provider tiles",
  ),
  optional(
    "src/sections/connections/",
    CONNECTORS,
    "catalogue, connect forms, GitHub App",
  ),
  ...each(
    "src/sections/connections/",
    [
      "AwsKmsConnectFields",
      "GcpKmsConnectFields",
      "shared",
      "useAwsKmsConnect",
      "useGcpKmsConnect",
    ],
    (p) => optional(p, CLOUD, "cloud KMS connection panels"),
  ),
  ...each(
    "src/sections/connections/",
    [
      "BackupEnableSwitch",
      "GithubBackupRepo",
      "GithubBackupRepoEditor",
      "GithubBackupRepoResolve",
      "githubBackupRepoActions",
      "githubBackupRepoLoad",
      "useGithubBackupRepo",
    ],
    (p) => optional(p, GIT, "git backup controls"),
  ),

  // --- access ----------------------------------------------------------------
  optional(
    "src/sections/AccessSection",
    "access.authority",
    "access section root",
  ),
  optional("src/sections/access", "access.authority", "stylesheet"),
  optional(
    "src/sections/access/",
    "access.authority",
    "grants, requests, sessions, policies",
  ),
  optional(
    "src/sections/access/HostedRequestsPanel",
    "access.authority",
    "Access › Requests' hosted rows, loaded only with an Identity API; each opens /approve/:ref (ADR 0140)",
  ),
  ...each("src/sections/access/", ["Connector", "useConnectorDirectory"], (p) =>
    optional(p, CONNECTORS, "Access › Connectors tab (directory by reference)"),
  ),

  // --- identity --------------------------------------------------------------
  optional(
    "src/sections/IdentitySection",
    LOCAL_IAM,
    "identity section root; MIXED",
  ),
  shared(
    "src/sections/identity.css",
    "stylesheet shared by Activity and the Identity section",
  ),
  optional("src/sections/identity-section-model", LOCAL_IAM, "its view-model"),
  optional(
    "src/sections/identity/",
    LOCAL_IAM,
    "local directory, applications, passkeys",
  ),
  ...each(
    "src/sections/identity/",
    ["UsersPanel", "AgentsPanel", "DevicesPanel", "directory-panels"],
    (p) =>
      optional(
        p,
        "enterprise.directory-provisioning",
        "Identity API directory admin",
      ),
  ),
  optional(
    "src/sections/identity/org-signin/",
    "enterprise.directory-provisioning",
    "Identity › Organizations' sign-in panels: upstream, email domains, SCIM tokens (ADR 0140 step 12)",
  ),
  ...each(
    "src/sections/identity/",
    ["DeviceApproval", "DeviceOrganizationField", "use-approval-organizations"],
    (p) =>
      core(
        p,
        "identity.ceremonies",
        "the device-approval form /device and Identity › Devices share (ADR 0140)",
      ),
  ),
  core(
    "src/sections/identity/ConnectIdentityNote",
    "identity.ceremonies",
    "the note a ceremony shows; the Identity section stays optional (ADR 0153)",
  ),
  core(
    "src/sections/connections/ConnectorMark",
    SETTINGS,
    "provider mark Settings draws; brand paths load with Connections",
  ),
  ...each("src/sections/identity/", ["ProviderRouting"], (p) =>
    optional(p, "identity.federation", "operator provider surfaces"),
  ),

  // --- wallet / activity -----------------------------------------------------
  optional(
    "src/sections/WalletSection",
    "wallet.spending",
    "wallet section root",
  ),
  optional(
    "src/sections/wallet/",
    "wallet.spending",
    "budgets, methods, passes",
  ),
  optional(
    "src/sections/ActivitySection",
    "activity.log",
    "activity section root",
  ),
  optional(
    "src/sections/activity/",
    "activity.log",
    "the paged, searchable listing the page and its rail subtree share",
  ),

  // --- settings --------------------------------------------------------------
  core(
    "src/sections/SettingsSection",
    SETTINGS,
    "settings root; MIXED — static panels",
  ),
  core(
    "src/sections/SettingsSectionNav",
    SETTINGS,
    "tabs and panel slots; MIXED",
  ),
  core("src/sections/settings-section-nav-model", SETTINGS, "tab view-model"),
  core("src/sections/SettingsDangerPanel", SETTINGS, "Danger"),
  core("src/sections/settings.css", SETTINGS, "stylesheet"),
  core(
    "src/sections/settings/",
    SETTINGS,
    "General, Vaults, raw editor, view toggle",
  ),
  core(
    "src/sections/settings/page-tree",
    SETTINGS,
    "rail tree; MIXED — optional panels",
  ),
  core("src/sections/settings/InstallPanel", "install.pwa", "install panel"),
  ...each(
    "src/sections/settings/",
    ["ItemTypesPanel", "item-types/", "item-type-marketplace-model"],
    (p) => core(p, "vault.passwords", "item types and their marketplaces"),
  ),
  ...each(
    "src/sections/settings/",
    [
      "UnlockMethodsPanel",
      "security/",
      "VaultKeyProtectionPanel",
      "VaultProtectorRow",
      "useVaultKeyProtectionActions",
      "vault-key-protection",
    ],
    (p) => core(p, "vault.local-unlock", "unlock methods and protectors"),
  ),
  // The Identity account's rows and their ceremonies, in the same list and
  // sheet as the vault's keys (ADR 0140 D10, ADR 0091 §8).
  ...each(
    "src/sections/settings/security/",
    ["AccountFactorsPanel", "AccountFactorCeremony", "AccountTotpCeremony"],
    (p) => core(p, "identity.federation", "Identity account factor rows"),
  ),
  // Their model: list, add a passkey or TOTP, remove.
  core(
    "src/lib/account-factors",
    "identity.federation",
    "Identity account factors model (ADR 0140 D10)",
  ),
  ...each("src/sections/settings/", ["VaultKeyProtectionCeremonies"], (p) =>
    optional(p, CLOUD, "cloud KMS sheets; ceremonies MIXED"),
  ),
  ...each(
    "src/sections/settings/",
    ["AiModelRoles", "ModelProviderPanel", "ai-model-roles"],
    (p) =>
      optional(
        p,
        "support.local-ai",
        "model plane and roles; MIXED — remote providers",
      ),
  ),
  optional(
    "src/sections/settings/AmbientAuthPanel",
    "identity.ambient-sso",
    "ambient SSO panel",
  ),
  optional(
    "src/sections/settings/notification-routing-files",
    "notifications.routing",
    "Settings › Notifications' files: routing.json, channels.json, bindings.json (ADR 0134, 0140 D9)",
  ),
  optional(
    "src/sections/settings/local-notifications-files",
    "notifications.local",
    "Settings › Features' local-notifications.json (ADR 0134, 0162)",
  ),
  optional(
    "src/sections/settings/FeatureBindingsPanel",
    CONNECTORS,
    "capability → connector bindings",
  ),
];
