import { compositionStore } from "@opensesame/app-core/lib/capabilities/store.js";
import {
  registerContributionForTest,
  resetContributionsForTest,
} from "@opensesame/app-core/lib/contributions.js";
import type { EffectivePlan } from "@opensesame/capability-composition";
import type { WebMcpToolSpec } from "@opensesame/webmcp";
import { afterEach, describe, expect, it, vi } from "vitest";
import { tagWebMcpTool } from "../ports-b.js";
import { webMcpSdkSeams } from "./registrar.js";
import {
  approvedTool,
  contributedTools,
  holdScope,
  toolSetKey,
} from "./surface.js";

function tool(name: string, operations: string[]): WebMcpToolSpec {
  return tagWebMcpTool({
    name,
    description: name,
    inputSchema: { type: "object", properties: {} },
    execute: async () => ({}),
    capabilityIds: operations,
    scope: "boot",
  });
}

afterEach(() => {
  resetContributionsForTest();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the WebMCP surface exposes only what the plan approves", () => {
  it("needs the operation it is owned by, not every one it serves", () => {
    // The identity summary is owned by identity.whoami and also serves
    // identity.admin, which only directory provisioning approves.
    const both = tool("both", ["identity.whoami", "identity.admin"]);
    expect(approvedTool(both, ["identity.whoami"])).toBe(true);
    expect(approvedTool(both, ["identity.admin"])).toBe(false);
  });

  it("never exposes an untagged tool", () => {
    const untagged: WebMcpToolSpec = {
      name: "untagged",
      description: "",
      inputSchema: { type: "object", properties: {} },
      execute: async () => ({}),
    };
    expect(approvedTool(untagged, ["app.status"])).toBe(false);
  });

  it("drops a contributed tool whose operation the plan withdrew", () => {
    registerContributionForTest("webmcp-tool", tool("kept", ["app.status"]));
    registerContributionForTest(
      "webmcp-tool",
      tool("withdrawn", ["vault.export"]),
    );
    approve(["app.status"]);
    expect(contributedTools("boot").map((t) => t.name)).toEqual(["kept"]);
  });

  it("registers only the newest navigation schema when a tab arrives during SDK loading", async () => {
    approve(["app.navigate"]);
    registerContributionForTest(
      "webmcp-tool",
      tool("opensesame_navigate", ["app.navigate"]),
    );
    const unregister = vi.fn();
    const registerTool = vi.fn(() => unregister);
    vi.stubGlobal("navigator", { modelContext: { registerTool } });
    const sdk = await webMcpSdkSeams.load();
    let release = () => {};
    const loading = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.spyOn(webMcpSdkSeams, "load").mockImplementation(async () => {
      await loading;
      return sdk;
    });
    const lifetime = new AbortController();
    try {
      holdScope("boot", () => contributedTools("boot"), lifetime.signal);
      registerContributionForTest("command-path", {
        path: "/identity?view=devices",
        label: "Identity · Devices",
      });
      release();
      await vi.waitFor(() => expect(registerTool).toHaveBeenCalledOnce());
      expect(JSON.stringify(registerTool.mock.calls)).toContain(
        "/identity?view=devices",
      );
    } finally {
      lifetime.abort();
    }
    expect(unregister).toHaveBeenCalledOnce();
  });

  it("refreshes the schema for a tab contributed after registration and removes it again", () => {
    approve(["app.navigate"]);
    registerContributionForTest(
      "webmcp-tool",
      tool("opensesame_navigate", ["app.navigate"]),
    );
    const first = toolSetKey(contributedTools("boot"));
    const path = "/identity?view=devices";
    const revoke = registerContributionForTest("command-path", {
      path,
      label: "Identity · Devices",
    });
    const current = contributedTools("boot");
    expect(JSON.stringify(current[0]?.inputSchema)).toContain(path);
    expect(toolSetKey(current)).not.toBe(first);
    revoke();
    expect(toolSetKey(contributedTools("boot"))).toBe(first);
  });
});

function approve(approvedOperations: string[]) {
  const plan: EffectivePlan = {
    identity: {
      instanceId: "surface-test",
      installationId: "surface-test",
      vaultId: null,
      distributionId: "surface-test",
      policyRevision: "surface-test",
      selectionRevision: "1",
      planDigest: "sha256:surface-test",
    },
    provenance: "personal-local",
    policyValid: true,
    capabilities: {},
    approvedCapabilities: [],
    approvedModules: [],
    approvedOperations,
    approvedItemKinds: [],
    requiredWorkerVariant: null,
    conflicts: [],
    consent: {
      addedRoots: [],
      removedRoots: [],
      changedExposure: [],
      addedDependencies: [],
      requiredNotAccepted: [],
    },
    network: { externalServices: "allow", allowedServiceOrigins: [] },
  };
  vi.spyOn(compositionStore, "getSnapshot").mockReturnValue({
    ...compositionStore.getSnapshot(),
    plan,
  });
}
