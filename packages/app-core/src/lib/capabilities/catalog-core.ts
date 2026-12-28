/**
 * Core-tier descriptors: always present in every distribution and plan
 * (ownership.md §5). They are listed so their exposure is declared and a
 * consent receipt can bind it, never so they can be switched off.
 *
 * Operation ids come from `@opensesame/capability-registry`'s
 * `OPERATION_CAPABILITY` map; the catalog test asserts the two agree.
 */

import { type AuthoredDescriptor, core } from "./descriptor.js";

export const CORE_DESCRIPTORS: readonly AuthoredDescriptor[] = [
  core(
    "shell.navigation",
    "Shell and navigation",
    "The rail, routes, crumbs, command bar, keymap and statusline every other capability contributes into.",
    {
      operationIds: ["app.navigate", "app.status", "client.command_bar"],
    },
  ),
  core(
    "vault.passwords",
    "Vault items",
    "The base secret and the file. Item list, editor, TOTP codes, website matching and the health report. Other item types are optional.",
    {
      operationIds: [
        "password_provider.reveal",
        "vault.workflow.find_references",
        "vault.workflow.inventory",
        "vault.workflow.audit_organization",
        "vault.workflow.env_template",
        "vault.workflow.create_private",
        "vault.workflow.compare_private",
        "vault.workflow.update_private",
        "vault.account.pepper",
        "vault.item.create",
        "vault.item.set",
        "vault.item.share",
        "vault.item_types.install",
        "vault.item_types.list",
        "vault.item_types.marketplace",
        "vault.items.read_meta",
        "vault.items.reveal",
        "vault.items.search",
        "vault.items.write_meta",
        "vault.login_draft",
        "vault.totp.code",
      ],
      egress: [
        {
          class: "external-service",
          purpose:
            "git repositories a person lists as item-type marketplaces, read only when they open one (ADR 0134)",
          automatic: false,
        },
      ],
      // Untrusted website-pattern regexes run in a disposable worker.
      environments: ["document", "dedicated-worker"],
      browserPermissions: ["clipboard-write"],
      keyAccess: "item-plaintext",
      itemKinds: ["secret", "file"],
    },
  ),
  core(
    "vault.local-unlock",
    "Local unlock",
    "Manage unlock methods, recovery and safety settings. Switch vaults, prepare for travel or reset this browser.",
    {
      operationIds: [
        "device.browser_reset",
        "vault.protectors.manage",
        "vault.protectors.rotate",
        "vault.recovery_codes",
        "vault.second_step.code",
        "vaults.duress_code",
        "vault.retired_credentials.manage",
        "vault.agent_canaries.manage",
        "vaults.switch",
        "vaults.travel",
        "vaults.travel_items",
      ],
      egress: [
        {
          class: "external-service",
          purpose:
            "configured Identity API second-step codes and owner-requested management of the explicitly paired canary receiver",
          automatic: false,
        },
      ],
      browserPermissions: ["webauthn"],
      keyAccess: "protector-wrap",
      offlineLimits:
        "Emailed and texted second-step codes need the Identity API; every local protector works offline.",
    },
  ),
  core(
    "backup.local-encrypted",
    "Encrypted local backup",
    "Export the vault as one encrypted file, import it back, and recover from it on a new device.",
    {
      operationIds: ["vault.export"],
      keyAccess: "protector-wrap",
    },
  ),
  core(
    "identity.brokered-signin",
    "Sign-in and guest",
    "The front door: the compiled-in broker road, continue as guest, seal a local vault, and sign out or switch account.",
    {
      operationIds: [
        "identity.login",
        "identity.signout",
        "identity.switch_account",
        "identity.whoami",
      ],
      egress: [
        {
          class: "external-service",
          purpose:
            "the compiled-in sign-in broker and, when one is configured, the Identity API",
          automatic: false,
        },
        {
          class: "user-mediated-navigation",
          purpose: "the OpenID redirect a person starts by pressing a provider",
          automatic: false,
        },
      ],
      browserPermissions: ["webauthn"],
      // A sign-in PRF assertion may wrap the vault key (#451).
      keyAccess: "protector-wrap",
      offlineLimits:
        "Guest and a local-only seal work offline; a brokered sign-in needs the broker.",
    },
  ),
  core(
    "settings.core",
    "Settings",
    "General, Security, Vaults, Features, Integrations and Danger, the deployment setup record and the runtime endpoint file.",
    {
      operationIds: ["setup.first_run"],
      egress: [
        {
          class: "application-assets",
          purpose:
            "os-runtime-config.json beside the bundle, read once at boot",
          automatic: true,
        },
      ],
    },
  ),
  core(
    "install.pwa",
    "Install offer",
    "The install card and mark, persistent storage, update checks and the core-only service worker that keeps the shell offline.",
    {
      operationIds: ["app.install"],
      environments: ["document", "service-worker"],
      egress: [
        {
          class: "application-assets",
          purpose: "the shell and approved asset plan the worker caches",
          automatic: true,
        },
      ],
      browserPermissions: ["persistent-storage"],
    },
  ),
];
