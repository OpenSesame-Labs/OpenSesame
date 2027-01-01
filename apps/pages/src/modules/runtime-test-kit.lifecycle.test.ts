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
  beforeActivate?: () => Promise<void>;
  afterDispose?: () => Promise<void>;
  checks?: Record<string, (t: TestContext, module: T) => void | Promise<void>>;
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

    const count = () => options.count?.(loaded.module) ?? kinds.length;
    it(registration, async () => {
      await expectLifecycle(loaded.module.capabilityRuntime, {
        capability,
        kinds,
        count: count(),
      });
    });

    for (const [title, check] of Object.entries(options.checks ?? {})) {
      it(title, async () => {
        const fetcher = vi.spyOn(globalThis, "fetch");
        const t = createTestContext();
        await options.beforeActivate?.();
        const handle = await loaded.module.capabilityRuntime.activate(t.ctx);
        try {
          expect(t.liveKinds()).toEqual([...kinds].sort());
          expect(t.registered).toHaveLength(count());
          await check(t, loaded.module);
          await Promise.resolve();
          expect(t.egressCalls).toEqual([]);
          expect(fetcher).not.toHaveBeenCalled();
        } finally {
          for (let attempt = 0; attempt < 2; attempt++) {
            await handle.dispose();
            expect(t.liveKinds()).toEqual([]);
            for (const record of t.registered)
              expect(record.revokeCalls).toBe(1);
            await options.afterDispose?.();
          }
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

lifecycle(
  "activity.log",
  () => import("./activity.log/runtime.js"),
  "registers the activity section, routes, jump and target (LOAD-09)",
  [
    "command-path",
    "keymap-jump",
    "route",
    "section",
    "tutorial-goal",
    "tutorial-route",
    "tutorial-target",
  ],
  {
    count: () => 1 + 1 + 3 + 1 + 1 + 1 + 1,
    checks: {
      "names the entries exactly, including the /wallet/activity alias": (
        t,
      ) => {
        expect(
          t
            .entries("section")
            .map((s) => [s.id, s.to, s.jump, s.icon, s.order]),
        ).toEqual([["activity", "/activity", "y", "clock", 60]]);
        expect(t.entries("route").map((r) => [r.id, r.path, r.framed])).toEqual(
          [
            ["activity", "/activity", true],
            ["activity-event", "/activity/:eventId", true],
            ["wallet-activity-alias", "/wallet/activity", false],
          ],
        );
        expect(t.entries("command-path")).toEqual([
          { path: "/activity", label: "Activity" },
        ]);
        expect(t.entries("keymap-jump")).toEqual([
          { key: "y", path: "/activity" },
        ]);
        expect(t.entries("tutorial-target").map((d) => d.id)).toEqual([
          "nav.activity",
        ]);
        expect(t.entries("tutorial-goal").map((d) => d.id)).toEqual([
          "shell.sections.activity",
        ]);
        expect(t.entries("tutorial-route").map((d) => d.id)).toEqual([
          "/activity",
        ]);
      },
    },
  },
);

lifecycle(
  "sharing.trusted-contacts",
  () => import("./sharing.trusted-contacts/runtime.js"),
  "registers the Trusted contacts Security panel and its walkthrough, and disposes them (LOAD-09)",
  ["settings-panel", "tutorial-goal", "tutorial-route", "tutorial-target"],
  {
    count: (runtime) =>
      1 +
      runtime.TUTORIAL.targets.length +
      runtime.TUTORIAL.goals.length +
      runtime.TUTORIAL.routes.length,
    checks: {
      "draws one panel inside Security, with no settings file and no network": (
        t,
      ) => {
        const [panel] = t.entries("settings-panel");
        expect(panel?.id).toBe("trusted-contacts");
        expect(panel?.label).toBe("Trusted contacts");
        expect(panel?.category).toBe("security");
        expect(panel?.order).toBe(330);
        expect(panel?.files).toBeUndefined();
        expect(t.entries("settings-category")).toEqual([]);
      },
    },
  },
);

lifecycle(
  "vault.interop-formats",
  () => import("./vault.interop-formats/runtime.js"),
  "registers its Import and type Export keys and disposes them (LOAD-09)",
  ["vault-command"],
  {
    count: () => 2,
    checks: {
      "puts Import beside the vault's name and a type's Import and Export in its list, and revokes them on dispose":
        (t, module) => {
          const records = t.registered.filter(
            (entry) => entry.kind === "vault-command",
          );
          expect(records.map((record) => record.entry)).toEqual([
            module.IMPORT_COMMAND,
            module.TYPE_EXPORT_COMMAND,
          ]);
          expect(module.IMPORT_COMMAND).toMatchObject({
            id: "import",
            order: 10,
          });
          expect(module.IMPORT_COMMAND.Command).toBeDefined();
          expect(module.IMPORT_COMMAND.TypeCommand).toBeDefined();
          // The whole vault's Export is the encrypted backup, never this one.
          expect(module.TYPE_EXPORT_COMMAND.Command).toBeUndefined();
          expect(module.TYPE_EXPORT_COMMAND.TypeCommand).toBeDefined();
        },
      "draws no Settings panel: the Formats and Sealed store rows are gone": (
        t,
      ) => {
        expect(
          t.registered.filter((entry) => entry.kind === "settings-panel"),
        ).toEqual([]);
        // Nothing is fetched and no Wasm is pulled by activating: KDBX and
        // Argon2 are import()ed from `parse()`, not from the module graph.
      },
    },
  },
);

lifecycle(
  "support.guided-help",
  () => import("./support.guided-help/runtime.js"),
  "registers the two guidance tools and disposes them (LOAD-09)",
  ["shell-wrapper", "webmcp-tool"],
  {
    count: () => 3,
    checks: {
      "tags each tool with the operation the core filters it by": (t) => {
        expect(t.entries("webmcp-tool")).toMatchObject([
          { name: "opensesame_help", operationId: "client.support" },
          { name: "opensesame_guide_start", operationId: "client.tutorial" },
        ]);
      },
      "wraps the shell with the support tree and takes it back": (t) => {
        const [wrapper] = t.entries("shell-wrapper");
        expect(wrapper).toMatchObject({ id: "support", order: 10 });
        expect(wrapper?.Wrapper).toBeTypeOf("function");
      },
    },
  },
);

// Read the slot from the same cold graph as the runtime after resetModules.
async function panels() {
  const slot = await import("../sections/identity/tailnet-devices-slot.js");
  return slot.currentTailnetDevices();
}
const emptySlot = async () => expect(await panels()).toBeNull();

lifecycle(
  "networking.tailnet-devices",
  () => import("./networking.tailnet-devices/runtime.js"),
  "registers only its walkthrough in the shell; its panels go in the Devices slot",
  ["tutorial-goal", "tutorial-target"],
  {
    count: ({ TUTORIAL }) => TUTORIAL.targets.length + TUTORIAL.goals.length,
    beforeActivate: emptySlot,
    checks: {
      "fills the slot on activation, reaches no network, and empties it on dispose":
        async () => expect(await panels()).not.toBeNull(),
    },
    afterDispose: emptySlot,
  },
);
