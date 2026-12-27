import { planWith } from "@opensesame/app-core/lib/capabilities/__tests__/plan-with.js";
import { CAPABILITY_CATALOG } from "@opensesame/app-core/lib/capabilities/catalog.js";
import { capabilityPorts } from "@opensesame/app-core/lib/configuration/capabilities-ports.js";
import { describe, expect, it } from "vitest";
import {
  type SetupTopic,
  canSetUpDirectory,
  featureSetup,
  providerSetup,
  resetSetup,
  setupLink,
} from "./setup-suggestions.js";

Object.assign(capabilityPorts, { CAPABILITY_CATALOG });
const context = {
  canPair: true,
  hasLocalAI: true,
  backupConfigured: false,
  connectorsOpen: false,
};
const destinations: [SetupTopic, string, string][] = [
  ["assist", "support.local-ai", "ai/support.local-ai"],
  ["autofill", "vault.browser-autofill", "autofill"],
  ["reset", "ai.password-reset", "password-reset"],
  ["checks", "vault.security-checks", "security-checks"],
  ["live", "sharing.live", "sharing/sharing.live"],
  ["contacts", "sharing.trusted-contacts", "sharing/sharing.trusted-contacts"],
  ["alerts", "notifications.local", "local-notifications"],
  ["wallet", "wallet.spending", "payments"],
  ["connections", "connectors.external", "connections"],
];

describe("task-specific setup", () => {
  it.each(destinations)(
    "points %s at its own switch only when available and off",
    (topic, id, path) => {
      expect(setupLink(topic, planWith([]), context)?.to).toBe(
        `/settings/features/${path}`,
      );
      expect(setupLink(topic, planWith([id]), context)).toBeNull();
      for (const restriction of [
        { distributed: false },
        { permitted: false },
        { runtimeSupported: false },
        { selected: true },
        { required: true },
        { restartRequired: true },
      ]) {
        const plan = planWith([], new Map([[id, restriction]]));
        expect(setupLink(topic, plan, context)).toBeNull();
      }
    },
  );

  it("respects disabled dependencies, invalid plans and absent browser features", () => {
    const optedOut = planWith(
      [],
      new Map([
        ["vault.security-checks", { reasons: ["DISABLED_IN_VAULT"] as const }],
      ]),
    );
    expect(setupLink("checks", optedOut, context)).toBeNull();
    const plan = planWith(
      [],
      new Map([["networking.tailnet", { permitted: false }]]),
    );
    expect(setupLink("autofill", plan, context)).toBeNull();
    expect(
      setupLink("autofill", planWith([]), { ...context, canPair: false }),
    ).toBeNull();
    expect(
      setupLink("assist", planWith([]), { ...context, hasLocalAI: false }),
    ).toBeNull();
    expect(
      setupLink("types", { ...plan, policyValid: false }, context),
    ).toBeNull();
    expect(setupLink("types", plan, context)?.to).toBe("/settings/item-types");
  });

  it("leads to a usable backup destination or its prerequisite without bypassing network policy", () => {
    const off = planWith([]);
    const on = planWith(["connectors.external"]);
    const ready = { ...context, connectorsOpen: true };
    expect(setupLink("backup", off, context)?.to).toBe(
      "/settings/features/connections?setup=backups",
    );
    expect(setupLink("backup", on, context)).toBeNull();
    expect(setupLink("backup", on, ready)?.to).toBe(
      "/settings/integrations#integration-backups",
    );
    expect(
      setupLink("backup", on, { ...ready, backupConfigured: true }),
    ).toBeNull();
    expect(
      setupLink(
        "backup",
        { ...on, network: { ...on.network, externalServices: "deny" } },
        ready,
      ),
    ).toBeNull();
    expect(
      setupLink(
        "backup",
        planWith([], new Map([["backup.git-remote", { approved: false }]])),
        context,
      ),
    ).toBeNull();
  });

  // A core-only build drops this code (OPENSESAME_OPTIONAL_FEATURES). That is
  // safe only while the policy already answers null for everything it drops.
  it("has nothing but item types to offer where no optional feature ships", () => {
    const plan = planWith(
      [],
      new Map(
        CAPABILITY_CATALOG.capabilities
          .filter(({ tier }) => tier !== "core")
          .map(({ id }) => [id, { distributed: false }]),
      ),
    );
    expect(setupLink("types", plan, context)?.to).toBe("/settings/item-types");
    expect(canSetUpDirectory(plan)).toBeFalsy();
    for (const connectorsOpen of [false, true]) {
      const open = { ...context, connectorsOpen };
      expect(setupLink("backup", plan, open)).toBeNull();
      for (const [topic] of destinations)
        expect(setupLink(topic, plan, open), topic).toBeNull();
      expect(featureSetup(plan, "autofill")).toBeNull();
      expect(providerSetup(plan, "backups", connectorsOpen)).toBeNull();
      expect(providerSetup(plan, "password-reset", connectorsOpen)).toBeNull();
      for (const reason of [
        "feature-off",
        "runtime",
        "model",
        "approval",
      ] as const)
        expect(resetSetup(plan, reason, connectorsOpen), reason).toBeNull();
    }
  });
});
