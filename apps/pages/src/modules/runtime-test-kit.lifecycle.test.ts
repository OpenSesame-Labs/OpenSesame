/** @vitest-environment jsdom */
import type { CapabilityModule } from "@opensesame/app-core/lib/capabilities/runtime-contract.js";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  NO_SIDE_EFFECTS,
  type SpiedImport,
  expectLifecycle,
  importUnderSpies,
} from "./runtime-test-kit.js";
import { type TestContext, createTestContext } from "./test-context.js";

type RuntimeOptions<T> = {
  checks?: Record<string, (t: TestContext, module: T) => void>;
  importTitle?: string;
  count?: (module: T) => number;
};

function lifecycle<T extends CapabilityModule>(
  capability: string,
  load: () => Promise<T>,
  registration: string,
  kinds: string[],
  options: RuntimeOptions<T> = {},
) {
  describe(`${capability} runtime`, { concurrent: false }, () => {
    let loaded: SpiedImport<T>;
    beforeAll(async () => {
      // Each runtime gets a cold graph, including shared dependencies.
      // Preserve the first evaluation across retries and filtered test runs.
      vi.resetModules();
      loaded = await importUnderSpies(load);
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });

    const title =
      options.importTitle ??
      "imports with no fetch, timer, DOM or storage side effect";
    it(title, () => {
      expect(loaded.effects).toEqual(NO_SIDE_EFFECTS);
      expect(loaded.module.capabilityRuntime.capability).toBe(capability);
    });

    it(registration, async () => {
      await expectLifecycle(loaded.module.capabilityRuntime, {
        capability,
        kinds,
        count: options.count?.(loaded.module) ?? kinds.length,
      });
    });

    for (const [title, check] of Object.entries(options.checks ?? {})) {
      it(title, async () => {
        const fetcher = vi.spyOn(globalThis, "fetch");
        const t = createTestContext();
        const handle = await loaded.module.capabilityRuntime.activate(t.ctx);
        try {
          check(t, loaded.module);
          await Promise.resolve();
          expect(t.egressCalls).toEqual([]);
          expect(fetcher).not.toHaveBeenCalled();
        } finally {
          await handle.dispose();
          await handle.dispose();
        }
      });
    }
  });
}

const noHydration = (t: TestContext) => expect(t.hydrated).toEqual([]);
const offline = { checks: { "reaches no network on activation": noHydration } };

lifecycle(
  "sharing.household",
  () => import("./sharing.household/runtime.js"),
  "registers nothing and still hands back a disposable handle (LOAD-09)",
  [],
);
lifecycle(
  "sharing.relay",
  () => import("./sharing.relay/runtime.js"),
  "registers the organization vault directory",
  ["settings-panel"],
  offline,
);
lifecycle(
  "enterprise.ca-administration",
  () => import("./enterprise.ca-administration/runtime.js"),
  "registers nothing: Pages carries no Host CA surface yet",
  [],
  offline,
);
lifecycle(
  "backup.cloud-secrets",
  () => import("./backup.cloud-secrets/runtime.js"),
  "registers nothing and disposes cleanly (LOAD-09)",
  [],
  {
    checks: {
      "draws no SOPS row under Security": (t, module) => {
        expect(t.liveKinds()).not.toContain("settings-panel");
        expect(module).not.toHaveProperty("SOPS_DOCUMENT_PANEL");
      },
      "touches no KMS protector and reaches no network": noHydration,
    },
  },
);

for (const [load, expected] of [
  [
    () => import("./vault.passkey-records/runtime.js"),
    ["passkey", "Passkey", "passkeys", 20],
  ],
  [
    () => import("./vault.certificate-records/runtime.js"),
    ["certificate", "Certificate", "certs", 70],
  ],
] as const) {
  const [kind] = expected;
  lifecycle<CapabilityModule>(
    `vault.${kind}-records`,
    load,
    `registers only the ${kind} item kind (LOAD-09)`,
    ["item-kind"],
    {
      checks: {
        "names the kind exactly": (t) => {
          const items = t.entries("item-kind");
          expect(
            items.map((k) => [k.kind, k.label, k.segment, k.order]),
          ).toEqual([expected]);
          expect(items[0]?.Icon).toBeTypeOf("function");
        },
      },
    },
  );
}
for (const [capability, load, id, category, title] of [
  [
    "agents.surrogate-credentials",
    () => import("./agents.surrogate-credentials/runtime.js"),
    "plugin-surrogate-proxy",
    "features.feature-surrogates",
    "draws in the Surrogate credentials section, lists no file, and reaches no network on activation",
  ],
  [
    "vault.browser-autofill",
    () => import("./vault.browser-autofill/runtime.js"),
    "plugin-browser-autofill",
    "features.feature-autofill",
    "draws in the Browser autofill section, fills nothing, and reaches no network on activation",
  ],
] as const) {
  lifecycle<CapabilityModule>(
    capability,
    load,
    "registers the plugin tile in its section and its walkthrough",
    ["settings-panel", "tutorial-target", "tutorial-goal"],
    {
      checks: {
        [title]: (t) => {
          const [panel] = t.entries("settings-panel");
          expect(panel?.id).toBe(id);
          expect(panel?.category).toBe(category);
          if (capability === "agents.surrogate-credentials")
            expect(panel?.files?.list()).toEqual([]);
          expect(t.liveKinds()).toEqual([
            "settings-panel",
            "tutorial-goal",
            "tutorial-target",
          ]);
        },
      },
    },
  );
}

const routes = (t: TestContext) =>
  t.entries("route").map((r) => [r.id, r.path, r.framed, r.gate]);
lifecycle(
  "identity.site-broker",
  () => import("./identity.site-broker/runtime.js"),
  "registers the broker popup route and disposes it (LOAD-09)",
  ["route"],
  {
    checks: {
      "serves /broker/authorize on a locked device, unframed": (t) => {
        expect(routes(t)).toEqual([
          ["broker-authorize", "/broker/authorize", false, "any"],
        ]);
      },
    },
    importTitle:
      "imports with no fetch, timer, DOM, storage or postMessage listener",
  },
);
lifecycle(
  "identity.siop",
  () => import("./identity.siop/runtime.js"),
  "registers the authorize route and disposes it (LOAD-09)",
  ["route", "tutorial-goal"],
  {
    checks: {
      "serves /identity/siop behind the vault gate, framed": (t) => {
        expect(routes(t)).toEqual([
          ["identity-siop", "/identity/siop", true, undefined],
        ]);
        expect(t.entries("tutorial-goal").map((d) => d.id)).toEqual([
          "identity.local.siop.authorize",
        ]);
      },
    },
    count: (runtime) => 1 + runtime.TUTORIAL.goals.length,
  },
);
