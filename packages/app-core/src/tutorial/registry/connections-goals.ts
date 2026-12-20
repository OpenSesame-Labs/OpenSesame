/**
 * Goals and authored help the `connectors.external` capability contributes
 * (`tutorial-goal` and help-topic contributions, registered on activation).
 */

import type { GuideGoalDescriptor, HelpTopic } from "./goals.js";

/**
 * The steps every tutorial that says it connects a provider ends with.
 *
 * A tour that only opens the list a provider is chosen from has not shown
 * anybody how to connect one. These steps go the rest of the way, on the
 * provider's own page whichever form that provider draws: choose a provider,
 * fill in what it asks for, connect, and see the page confirm it. The page
 * marks its heading (`connections.page`) and every form's commit
 * (`GuideCommitScope`), and says the connection is made by drawing its status
 * line as `connections.connect.complete`. The commit waits on that as a state
 * (`connections.page-connected`), not as an appearance: on a phone the status
 * line is scrolled away above the form when the save lands.
 *
 * Choosing the provider and connecting are the person's moves. The goals
 * listed in `CONNECTOR_WALK_GOALS` hold Next on them, so the tour cannot claim
 * a connection the person has not made, and `verify:tutorials` walks them by
 * making those moves (`tutorial-seed.mjs`) rather than with Next alone.
 *
 * Authored, checked-in prose; compiled by the same parser and validator model
 * output goes through (ADR 0088).
 */

/**
 * Points at the head of the list a provider is chosen from, and waits for its
 * page. The list itself is too tall to light: the dim passes clicks, so the
 * person chooses from the tiles under the lit heading.
 */
export function chooseProviderStep(
  head: string,
  message: string,
  side: "top" | "bottom",
): string[] {
  return [
    `focus "${head}" "${message}" side=${side}`,
    'wait target "connections.page" event=appear timeout=60000',
  ];
}

/** On the provider's page: the form, the commit, and the confirmation. */
export const CONNECT_PROVIDER_STEPS: readonly string[] = [
  'focus "connections.page" "This is the provider\'s page. Fill in the form below it: where there is more than one way to sign in, choose one first, then enter what the provider asks for. The links under the form open the provider\'s own console, where you create the key or app it needs." side=bottom',
  'focus "connections.connect.commit" "Select this to connect. The details are checked with the provider before anything is saved, and the credential is sealed in your vault. A provider that signs in with OAuth opens its own consent window first." side=top',
  'wait state "connections.page-connected" is=true timeout=60000',
  'focus "connections.connect.complete" "Connected. The provider accepted the connection, and this line says so." side=bottom',
];

/**
 * The goals whose action steps wait for the person: Next stays held until
 * they have chosen a provider and the connection is made.
 */
export const CONNECTOR_WALK_GOALS: ReadonlySet<string> = new Set([
  "connection.create",
  "settings.backup",
  "integration.identity",
  "integration.encryption",
  "integration.certificates",
  "integration.password-managers",
  "integration.cloud-secret-storage",
  "integration.payments",
  "integration.password-reset",
  "integration.ai",
  "integration.networking",
  "integration.services",
]);

export const CONNECTIONS_GOALS: readonly GuideGoalDescriptor[] = [
  {
    id: "connection.github.setup",
    title: "Set up GitHub",
    routes: ["/connections/github", "/settings/connections/github"],
    currentRouteOnly: true,
    requires: ["connections.github.native"],
    guide: [
      "guide/1",
      'goal "connection.github.setup"',
      'focus "connections.github.method" "Choose GitHub App or a personal access token. The controls below follow the method you choose." side=bottom',
      'say "For a GitHub App, name the app and the account that owns it; GitHub creates it and returns you here to install it. For a token, paste a fine-grained token and the repository for your encrypted backup."',
      'focus "connections.connect.commit" "Select this to create the app or verify the token. Nothing is saved until GitHub accepts it, and the credential is sealed in your vault." side=top',
      'wait state "connections.page-connected" is=true timeout=60000',
      'focus "connections.github.backup" "Once a repository is chosen, turn on Backup here. Choose to restore or create the first backup. Automatic updates begin after that backup succeeds." side=bottom',
      'success "GitHub is connected when its status says so, and backups run after the first one succeeds."',
      "end",
    ].join("\n"),
  },
  {
    id: "connection.create",
    title: "Connect a provider",
    routes: [],
    guide: [
      "guide/1",
      'goal "connection.create"',
      'say "Connect a provider from start to finish: choose it, give it what it asks for, and see it confirmed."',
      'navigate "/connections"',
      'wait route "/connections" timeout=15000',
      ...chooseProviderStep(
        "connections.provider-picker",
        "Search for the provider by name, category or connector ID, then select it below to open its page.",
        "bottom",
      ),
      ...CONNECT_PROVIDER_STEPS,
      'success "The provider is connected. It is listed under Connections, where you can open it again to re-authorize or revoke it."',
      "end",
    ].join("\n"),
  },
  {
    id: "connection.repair",
    title: "Repair a broken connection",
    routes: [],
    guide: [
      "guide/1",
      'goal "connection.repair"',
      'say "Finish an incomplete connection or authorize it again if the provider has invalidated it."',
      'wait state "vault.unlocked" is=true timeout=60000',
      'navigate "/connections"',
      'wait route "/connections" timeout=15000',
      'focus "connections.connected" "Review the connection status. Open Settings to re-authorize a connection if needed." side=bottom',
      "end",
    ].join("\n"),
  },
  {
    id: "connection.review",
    title: "Find your way around Connections",
    routes: ["/connections"],
    libraryOnly: true,
    guide: [
      "guide/1",
      'goal "connection.review"',
      'say "Connections lists your existing connections and the providers you can add. You approve a connection on its provider page."',
      'wait state "vault.unlocked" is=true timeout=60000',
      'navigate "/connections"',
      'wait route "/connections" timeout=15000',
      'focus "connections.reload" "Reload reads the connection list again. Use it after finishing an authorization somewhere else." side=bottom',
      'focus "connections.provider-picker" "Search the provider catalog here, then select a provider to open its page." side=top',
      'wait target "connections.catalog" event=appear timeout=15000',
      'navigate "/connections/git"',
      'wait route "/connections/git" timeout=15000',
      'focus "connections.back" "Select Back to return to all connections." side=right',
      'navigate "/connections"',
      'wait route "/connections" timeout=15000',
      'success "Find approved connections under Connected, or use the catalog to add one."',
      "end",
    ].join("\n"),
  },
  {
    id: "connection.revoke",
    title: "Revoke a connection",
    routes: ["/connections"],
    libraryOnly: true,
    // Revoke is drawn only for a connection that exists.
    requires: ["connections.any"],
    guide: [
      "guide/1",
      'goal "connection.revoke"',
      'say "Revoking a connection removes access for all projects and agents using it."',
      'wait state "vault.unlocked" is=true timeout=60000',
      'navigate "/connections"',
      'wait route "/connections" timeout=15000',
      'focus "connections.connected" "Find the connection you want to revoke and select Settings to open its page." side=top',
      'wait target "connections.revoke" event=appear timeout=60000',
      'focus "connections.authorize" "This panel is the connection itself: its status, the permissions it holds, and the keys to re-authorize or revoke it." side=top',
      'focus "connections.revoke" "Select Revoke twice to confirm, or Keep it to cancel. Projects and agents using this connection will lose access." side=top',
      'focus "connections.back" "Back returns to the full list." side=bottom',
      'navigate "/connections"',
      'wait route "/connections" timeout=15000',
      'success "A revoked connection leaves the list. Connect it again from the catalog when you need it."',
      "end",
    ].join("\n"),
  },
  {
    id: "connection.attention",
    title: "Finish a connection",
    routes: ["/connections"],
    libraryOnly: true,
    requires: ["connections.needs-attention"],
    guide: [
      "guide/1",
      'goal "connection.attention"',
      'say "Connections that need more authorization appear under Needs attention."',
      'navigate "/connections"',
      'wait route "/connections" timeout=15000',
      'focus "connections.attention" "Choose a connection here to finish its authorization or review its details." side=bottom',
      "end",
    ].join("\n"),
  },
  {
    id: "settings.backup",
    title: "Configure backup",
    routes: [],
    guide: [
      "guide/1",
      'goal "settings.backup"',
      'wait state "vault.unlocked" is=true timeout=60000',
      'navigate "/settings/integrations"',
      'wait route "/settings/integrations" timeout=15000',
      'scroll "integration.backups"',
      ...chooseProviderStep(
        "integration.backups",
        "Select where the encrypted backup goes, such as a git repository or a storage bucket, from the list below to open its page.",
        "bottom",
      ),
      ...CONNECT_PROVIDER_STEPS,
      'success "Backup is connected. Choose the repository or bucket on this page, then turn on the Backup switch beside its name. The first backup runs when you turn it on, and later ones follow each change."',
      "end",
    ].join("\n"),
  },
  {
    id: "settings.tailnet-sync",
    title: "Sync the vault with your other devices",
    routes: [],
    guide: [
      "guide/1",
      'goal "settings.tailnet-sync"',
      'navigate "/settings/features"',
      'wait route "/settings/features" timeout=15000',
      'scroll "feature.networking"',
      'focus "feature.networking" "Turn on Networking to sync this encrypted vault through a drive on your tailnet." side=bottom',
      'navigate "/settings/features/networking"',
      'wait route "/settings/features/networking" timeout=15000',
      'focus "settings.tailnet-sync" "Select Pair, then enter the code from the drive. On another device, unlock the restored vault with its enrolled method." side=top',
      "end",
    ].join("\n"),
  },
  {
    id: "settings.model-provider",
    title: "Choose voice and inference models",
    routes: [],
    // The picks are the on-device model's panel. WebMCP can leave the AI
    // section drawn while that model, and the remote support model, are off.
    requires: ["support.model-picks"],
    capabilities: ["support.local-ai"],
    guide: [
      "guide/1",
      'goal "settings.model-provider"',
      'wait state "vault.unlocked" is=true timeout=60000',
      'navigate "/settings/features"',
      'wait route "/settings/features" timeout=15000',
      'scroll "feature.ai"',
      'focus "feature.ai" "Select Next to open model settings." side=bottom',
      'navigate "/settings/features/ai/support.local-ai"',
      'wait route "/settings/features/ai/support.local-ai" timeout=15000',
      'focus "settings.model-provider" "Choose voice and inference models. Connect hosted providers in Integrations." side=bottom',
      "end",
    ].join("\n"),
  },
];

export const CONNECTIONS_HELP: readonly HelpTopic[] = [
  {
    id: "help.connection.github.setup",
    title: "How do I set up GitHub?",
    answer:
      "Choose GitHub App or personal access token on this page. For an app, create and install it, choose a repository and enable backup. Restore or make the first backup before automatic updates begin. For a token, enter the token and repository details, then verify the connection.",
    routes: ["/connections/github", "/settings/connections/github"],
    goal: "connection.github.setup",
    keywords: ["github", "setup", "configure", "app", "token", "repository"],
  },
  {
    id: "help.connection.create",
    title: "How do I connect a provider?",
    answer:
      "In Connections, search for a provider and open its page. Follow its authorization steps, then grant access to the projects or agents that need it.",
    routes: [],
    goal: "connection.create",
    keywords: [
      "connection",
      "connect",
      "provider",
      "integration",
      "oauth",
      "authorize",
      "link",
      "catalog",
      "github",
      "google",
      "slack",
      "api",
    ],
  },
  {
    id: "help.connection.broken",
    title: "A connection stopped working. What now?",
    answer:
      "Open the connection in Connections and select Renew now or authorize it again. If the list does not load, check your network connection.",
    routes: [],
    goal: "connection.repair",
    keywords: [
      "broken",
      "stopped working",
      "failed",
      "failing",
      "error",
      "renew",
      "expired",
      "revoked",
      "reauthorize",
      "fix",
      "repair",
      "not working",
    ],
  },
  {
    id: "help.tailnet-sync",
    title: "How do I sync the vault to my phone or another computer?",
    answer:
      "Run opensesame daemon drive create on a machine on your tailnet. Enable Networking in Settings → Features, then open Networking and enter the pairing code on each device.",
    routes: [],
    goal: "settings.tailnet-sync",
    keywords: [
      "sync",
      "tailscale",
      "tailnet",
      "phone",
      "another device",
      "enpass",
      "wi-fi sync",
      "pair",
    ],
  },
  {
    id: "help.backup",
    title: "How do I back up the vault?",
    answer:
      "In Vault, select Export to save an encrypted backup. Import it on another device using the vault's existing unlock method. For automatic backups, configure a git provider under Settings → Integrations → Backups.",
    routes: [],
    goal: "settings.backup",
    keywords: [
      "backup",
      "back up",
      "export",
      "restore",
      "github",
      "sync",
      "copy",
      "another device",
      "recover",
      "move vault",
    ],
  },
];
