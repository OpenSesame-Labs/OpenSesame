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
 * making those moves (`tutorial-connector.mjs`) rather than with Next alone.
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
