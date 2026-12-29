/**
 * Optional descriptors — the runtime-installed plugins (ADR 0150 §7,
 * `spec/plugins/catalog.json`). Advanced and default off: nothing of either
 * is in the default bundle or the default binary. The capability here is the
 * Settings section that shows a plugin a person installed at a terminal and
 * switches it on the daemon they paired; the plugin itself is never loaded
 * into the page. A drift test pins these ids to the plugin catalog
 * (`lib/plugins/catalog.test.ts`).
 */

import { type AuthoredDescriptor, optional } from "./descriptor.js";

/** The one purpose a plugin capability's requests declare (egress port). */
export const PLUGIN_DAEMON_PURPOSE =
  "the daemon a person paired over the tailnet, for one plugin's state and switch";
// The purpose text is part of the capability's exposure digest; pairing
// (`opensesame plugins pair`) is a request to that same daemon.

const DAEMON_EGRESS = {
  class: "peer-or-local-network",
  purpose: PLUGIN_DAEMON_PURPOSE,
  automatic: false,
} as const;

const OFFLINE =
  "Connect to your paired computer to check or change this setting.";

export const PLUGIN_FAMILY_DESCRIPTORS: readonly AuthoredDescriptor[] = [
  optional(
    "agents.surrogate-credentials",
    "Surrogate credentials",
    "Turn the proxy on or off and review recent alerts. Install it separately on your paired computer.",
    {
      // The daemon is reached on this machine or over the tailnet, paired
      // with `opensesame plugins pair` (ADR 0150 §7).
      dependencies: ["networking.tailnet"],
      operationIds: [
        "plugins.surrogate_proxy.switch",
        "plugins.surrogate_proxy.tripwires",
      ],
      egress: [DAEMON_EGRESS],
      requiresService: true,
      offlineLimits: OFFLINE,
    },
  ),
  optional(
    "vault.browser-autofill",
    "Browser autofill",
    "Check or change autofill on your paired computer. Install the browser extension separately.",
    {
      dependencies: ["networking.tailnet"],
      operationIds: ["plugins.browser_autofill.switch"],
      egress: [DAEMON_EGRESS],
      requiresService: true,
      offlineLimits: OFFLINE,
    },
  ),
];
