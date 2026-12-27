/**
 * One tutorial per integration: what a section of Settings › Integrations
 * lists, and what connecting one of its providers does and does not send.
 *
 * An integration is a third party a feature connects to, configured by
 * reference on the connector's own page, so every tour here is the same walk:
 * it navigates to the page, has the person choose a provider from the
 * section, and walks the provider's page until the connection is made
 * (`connections-goals.ts`), then says in a closing step what a connection holds. None of them depends on the feature
 * it extends being on. The sections that already have a task-shaped tour —
 * Backups — are not repeated here; `INTEGRATION_TUTORIALS` below says
 * which tutorial an integration opens. The switches are Settings › Features,
 * and `feature-goals.ts` tours those.
 *
 * Authored, checked-in prose; compiled by the same parser and validator model
 * output goes through (ADR 0088).
 */

import type { IntegrationId } from "../../lib/capabilities/integrations.js";
import type { GuideGoalDescriptor } from "./goals.js";

// The provider walk of `connections-goals.ts`. This file ships as data alone,
// so it cannot import it; `feature-goals.test.ts` holds the copies equal.
function chooseProviderStep(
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
const CONNECT_PROVIDER_STEPS: readonly string[] = [
  'focus "connections.page" "This is the provider\'s page. Fill in the form below it: where there is more than one way to sign in, choose one first, then enter what the provider asks for. The links under the form open the provider\'s own console, where you create the key or app it needs." side=bottom',
  'focus "connections.connect.commit" "Select this to connect. The details are checked with the provider before anything is saved, and the credential is sealed in your vault. A provider that signs in with OAuth opens its own consent window first." side=top',
  'wait state "connections.page-connected" is=true timeout=60000',
  'focus "connections.connect.complete" "Done. This line is the page\'s word that the provider is set up: a connection the provider accepted, or credentials sealed on this device that are checked when they are first used." side=bottom',
];

export const INTEGRATION_GOALS: readonly GuideGoalDescriptor[] = [
  {
    id: "integration.services",
    title: "Connect a service",
    routes: ["/settings"],
    libraryOnly: true,
    guide: [
      "guide/1",
      'goal "integration.services"',
      'say "Services groups developer APIs, productivity, communication, storage and CRM connections."',
      'navigate "/settings/integrations"',
      'wait route "/settings/integrations" timeout=15000',
      'scroll "integration.services"',
      ...chooseProviderStep(
        "integration.services",
        "Each tile opens the service configuration page. Choose its documented authentication method and permissions there.",
        "bottom",
      ),
      ...CONNECT_PROVIDER_STEPS,
      'success "The service is connected. Its credential is sealed in your vault, and the connection is used only through its approved route when you or an agent you grant it to asks for a provider operation."',
      "end",
    ].join("\n"),
  },
  {
    id: "integration.identity",
    title: "Connect an identity provider",
    routes: ["/settings"],
    libraryOnly: true,
    guide: [
      "guide/1",
      'goal "integration.identity"',
      'say "Connect an identity provider to let people sign in with an existing account."',
      'navigate "/settings/integrations"',
      'wait route "/settings/integrations" timeout=15000',
      'scroll "integration.identity"',
      ...chooseProviderStep(
        "integration.identity",
        "Select a provider to open its configuration.",
        "bottom",
      ),
      ...CONNECT_PROVIDER_STEPS,
      'success "The identity provider is connected and its credential is sealed in the vault. People can now choose it when they sign in."',
      "end",
    ].join("\n"),
  },
  {
    id: "integration.encryption",
    title: "Review encryption options",
    routes: ["/settings"],
    libraryOnly: true,
    guide: [
      "guide/1",
      'goal "integration.encryption"',
      'say "Review the available encryption options, including browser, hardware and cloud keys."',
      'navigate "/settings/integrations"',
      'wait route "/settings/integrations" timeout=15000',
      'scroll "integration.encryption"',
      ...chooseProviderStep(
        "integration.encryption",
        "Select a provider to open its configuration.",
        "bottom",
      ),
      ...CONNECT_PROVIDER_STEPS,
      'success "The key service is set up. Its credentials are encrypted in your vault; enroll it in Settings › Security as a key that opens this vault, which is when the key service is first asked to unwrap a key."',
      "end",
    ].join("\n"),
  },
  {
    id: "integration.certificates",
    title: "Connect a certificate authority",
    routes: ["/settings"],
    libraryOnly: true,
    guide: [
      "guide/1",
      'goal "integration.certificates"',
      'say "Connect a certificate authority to use it with OpenSesame."',
      'navigate "/settings/integrations"',
      'wait route "/settings/integrations" timeout=15000',
      'scroll "integration.certificates"',
      ...chooseProviderStep(
        "integration.certificates",
        "Select an authority to open its configuration.",
        "bottom",
      ),
      ...CONNECT_PROVIDER_STEPS,
      'success "The authority is connected. Certificates themselves are vault items, added from the vault."',
      "end",
    ].join("\n"),
  },
  {
    id: "integration.password-managers",
    title: "Connect a password manager",
    routes: ["/settings"],
    libraryOnly: true,
    guide: [
      "guide/1",
      'goal "integration.password-managers"',
      'say "Connect a supported password manager to use it alongside your vault."',
      'navigate "/settings/integrations"',
      'wait route "/settings/integrations" timeout=15000',
      'scroll "integration.password-managers"',
      ...chooseProviderStep(
        "integration.password-managers",
        "Select a password manager to open its configuration.",
        "bottom",
      ),
      ...CONNECT_PROVIDER_STEPS,
      'success "The password manager is connected. Its items can be used alongside your vault, and agents cannot read its values."',
      "end",
    ].join("\n"),
  },
  {
    id: "integration.cloud-secret-storage",
    title: "Connect a cloud secret store",
    routes: ["/settings"],
    libraryOnly: true,
    guide: [
      "guide/1",
      'goal "integration.cloud-secret-storage"',
      'say "Cloud secret storage lists the stores this installation can connect to — AWS, Azure, Google Cloud, Doppler, Vault, OpenBao and others."',
      'navigate "/settings/integrations"',
      'wait route "/settings/integrations" timeout=15000',
      'scroll "integration.cloud-secret-storage"',
      ...chooseProviderStep(
        "integration.cloud-secret-storage",
        "Select a store to open its configuration.",
        "bottom",
      ),
      ...CONNECT_PROVIDER_STEPS,
      'success "The secret store is connected, and the credential that reaches it is encrypted in your vault."',
      "end",
    ].join("\n"),
  },
  {
    id: "integration.payments",
    title: "Connect a payment provider",
    routes: ["/settings"],
    libraryOnly: true,
    guide: [
      "guide/1",
      'goal "integration.payments"',
      'say "The Wallet\'s budgets and passes can work with providers you connect — wallet passes and card issuers. An agent is given a budget; it is never given a card number."',
      'navigate "/settings/integrations"',
      'wait route "/settings/integrations" timeout=15000',
      'scroll "integration.payments"',
      ...chooseProviderStep(
        "integration.payments",
        "Select a provider to open its configuration.",
        "bottom",
      ),
      ...CONNECT_PROVIDER_STEPS,
      'success "The provider is connected, and its credential is sealed in the vault."',
      "end",
    ].join("\n"),
  },
  {
    id: "integration.password-reset",
    title: "Connect a password-reset runtime",
    routes: ["/settings"],
    libraryOnly: true,
    guide: [
      "guide/1",
      'goal "integration.password-reset"',
      'say "For automated resets, choose a browser under Integrations › Password reset and a model under Features › AI."',
      'navigate "/settings/integrations"',
      'wait route "/settings/integrations" timeout=15000',
      'scroll "integration.password-reset"',
      ...chooseProviderStep(
        "integration.password-reset",
        "Choose Vercel Sandbox, E2B or Browserbase CDP here. Each runtime opens its own configuration page.",
        "bottom",
      ),
      ...CONNECT_PROVIDER_STEPS,
      'success "Approve each reset yourself. If the site needs you, open the reset notice, take over and finish the checks before handing back."',
      "end",
    ].join("\n"),
  },
  {
    id: "integration.ai",
    title: "Connect an AI provider",
    routes: ["/settings"],
    libraryOnly: true,
    guide: [
      "guide/1",
      'goal "integration.ai"',
      'navigate "/settings/integrations"',
      'wait route "/settings/integrations" timeout=15000',
      'scroll "integration.ai"',
      ...chooseProviderStep(
        "integration.ai",
        "Connect an agent harness or AI model provider here. Voice and inference model choices are in Settings › Features › AI.",
        "bottom",
      ),
      ...CONNECT_PROVIDER_STEPS,
      'success "The provider is connected. The connection holds its configuration and a credential sealed in this vault."',
      "end",
    ].join("\n"),
  },
  {
    id: "integration.networking",
    title: "Connect a tailnet provider",
    routes: ["/settings"],
    libraryOnly: true,
    guide: [
      "guide/1",
      'goal "integration.networking"',
      'say "Connect a provider to reach your other devices through a tailnet."',
      'navigate "/settings/integrations"',
      'wait route "/settings/integrations" timeout=15000',
      'scroll "integration.networking"',
      ...chooseProviderStep(
        "integration.networking",
        "Select a provider to open its configuration.",
        "bottom",
      ),
      ...CONNECT_PROVIDER_STEPS,
      'success "The provider is connected, and its credential is sealed in the vault."',
      "end",
    ].join("\n"),
  },
];

/**
 * The tutorial each section of Settings › Integrations opens: its own tour
 * above, or the task-shaped tour that already covers it.
 */
export const INTEGRATION_TUTORIALS = {
  identity: "integration.identity",
  encryption: "integration.encryption",
  certificates: "integration.certificates",
  backups: "settings.backup",
  "password-managers": "integration.password-managers",
  "cloud-secret-storage": "integration.cloud-secret-storage",
  payments: "integration.payments",
  "password-reset": "integration.password-reset",
  ai: "integration.ai",
  networking: "integration.networking",
  services: "integration.services",
} as const satisfies Readonly<Record<IntegrationId, string>>;
