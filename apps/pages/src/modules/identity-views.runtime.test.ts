/** @vitest-environment jsdom */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { expectLifecycle, testRuntimeImport } from "./runtime-test-kit.js";
import { createTestContext } from "./test-context.js";

const directory = () =>
  import("./enterprise.directory-provisioning/runtime.js");
const federation = () => import("./identity.federation/runtime.js");
type Runtime = Awaited<ReturnType<typeof directory | typeof federation>>;

const ids = (names: string[]) => names.map((name) => `identity.${name}`);
const tutorialKinds = ["command-path", "tutorial-goal", "tutorial-target"];
const cases = [
  {
    capability: "enterprise.directory-provisioning",
    load: directory,
    title: "registers the directory tutorials and disposes them (LOAD-09)",
    detail: "hands the Identity section its panels and takes them back",
    tabs: "puts the four Identity-API tabs on the page and takes them back",
    labels: {
      people: "People",
      agents: "Agents",
      devices: "Devices",
      organization: "Organizations",
    },
    targets: ["people", "agents", "organization", "org-signin"],
    goals: [
      "organizations.review",
      "users.manage",
      "agents.manage",
      "device.approve",
    ],
  },
  {
    capability: "identity.federation",
    load: federation,
    title: "registers the federation contributions and disposes them (LOAD-09)",
    detail: "names the setup tabs, the tool and the authored entries exactly",
    tabs: "puts only the Providers tab on the page, and takes it back",
    labels: { providers: "Providers" },
    targets: ["providers", "register-idp"],
    goals: ["account.add"],
  },
];
const views = () => import("../sections/identity/identity-views.js");
const panels = () => import("../sections/identity/directory-panel-slot.js");

for (const spec of cases) {
  const { capability, load, labels, targets, goals } = spec;
  const kinds =
    load === directory
      ? tutorialKinds
      : [...tutorialKinds, "setup-panel", "webmcp-tool"];
  const paths = Object.entries(labels).map(([view, name]) => ({
    path: `/identity?view=${view}`,
    label: `Identity · ${name}`,
  }));
  describe(`${capability} runtime`, { concurrent: false }, () => {
    // The slot and views must come from the same cold graph as the runtime.
    beforeAll(() => {
      vi.resetModules();
    });
    const get = testRuntimeImport<Runtime>(capability, load);
    afterEach(async () => {
      vi.restoreAllMocks();
      (await views()).resetIdentityViewsForTests();
    });
    it(spec.title, async () => {
      const { capabilityRuntime, TUTORIAL } = get();
      // Four tab commands, or a command, two setup panels and a tool.
      const count = 4 + TUTORIAL.targets.length + TUTORIAL.goals.length;
      await expectLifecycle(capabilityRuntime, { capability, kinds, count });
    });

    for (const scope of ["tabs", "detail"] as const) {
      it(spec[scope], async () => {
        const { enabledIdentityViews } = await views();
        const { currentDirectoryPanels } = await panels();
        const empty = () => {
          expect(enabledIdentityViews()).toEqual([]);
          expect(currentDirectoryPanels()).toBeNull();
        };
        empty();
        const t = createTestContext();
        const handle = await get().capabilityRuntime.activate(t.ctx);
        try {
          expect(enabledIdentityViews()).toEqual(Object.keys(labels));
          if (scope === "tabs") {
            expect(t.entries("command-path")).toEqual(paths);
            expect(t.entries("tutorial-target").map((d) => d.id)).toEqual(
              ids(targets),
            );
            expect(t.entries("tutorial-goal").map((d) => d.id)).toEqual(
              ids(goals),
            );
          } else if (load === directory) {
            const { DIRECTORY_PANELS } = await import(
              "../sections/identity/directory-panels.js"
            );
            expect(currentDirectoryPanels()).toBe(DIRECTORY_PANELS);
          } else {
            expect(
              t
                .entries("setup-panel")
                .map((p) => [p.id, p.tab, p.rail, p.order]),
            ).toEqual([
              ["identity", "identity", "Identity", 30],
              ["mfa", "mfa", "MFA", 40],
            ]);
            expect(t.entries("webmcp-tool")).toMatchObject([
              {
                name: "opensesame_identity_read",
                operationIds: ["identity.whoami", "identity.admin"],
              },
            ]);
            expect(t.entries("tutorial-route")).toEqual([]);
          }
        } finally {
          await handle.dispose();
          empty();
          await handle.dispose();
          empty();
        }
      });
    }
  });
}
