import { assert, describe, expect, it } from "vitest";
import presets from "../../../../spec/connectors/connect-presets.json" with {
  type: "json",
};
import { type ConnectPlan, connectPlan, connectPlans } from "./connect-plan.js";
import { catalogProvider } from "./connector-catalog.js";

// Presets own connection details. The catalog owns names and categories (ADRs 0139 and 0147).
describe("a researched Connect preset", () => {
  it("names no provider and no category of its own", () => {
    const rows = [...presets.oauth, ...presets.api_key];
    expect(rows.length).toBeGreaterThan(100);
    const named = rows.filter((r) => "display_name" in r || "category" in r);
    expect(named.map((row) => row.service)).toEqual([]);
  });

  it("takes the catalog row's name and category", () => {
    for (const id of ["fal-ai", "higgsfield", "obsidian", "polar"]) {
      const row = catalogProvider(id);
      assert.isDefined(row, id);
      const { displayName: name, category } = row;
      expect(connectPlan(id), id).toMatchObject({ name, category });
    }
  });
});

function mcpOf(plan: ConnectPlan | undefined) {
  const method = plan?.methods.find((row) => row.kind === "mcp");
  return method?.mcp.status === "ok" ? method.mcp : null;
}

describe("MCP page rules come from spec/connectors/connect-presets.json", () => {
  it("gives Linear an MCP-only primary page with read selected and no configurable authentication", () => {
    const plan = connectPlan("linear");
    expect(plan?.primaryMethod).toBe("mcp");
    const mcp = mcpOf(plan);
    expect(mcp?.defaultScopes).toEqual(["read"]);
    expect(mcp?.configurable).toBe(false);
  });

  it("names only services with a published MCP method and scopes it advertises", () => {
    expect(presets.mcp.length).toBeGreaterThan(0);
    for (const { service, default_scopes = [] } of presets.mcp) {
      const mcp = mcpOf(connectPlan(service));
      assert.isNotNull(mcp, service);
      for (const scope of default_scopes)
        expect(mcp.scopes, service).toContain(scope);
    }
  });

  it("leaves every plan without a rule on the generic defaults", () => {
    const ruled = new Set(presets.mcp.map((rule) => rule.service));
    for (const plan of connectPlans().filter((row) => !ruled.has(row.id))) {
      const mcp = mcpOf(plan);
      expect(plan.primaryMethod, plan.id).toBeUndefined();
      expect(mcp?.defaultScopes, plan.id).toBeUndefined();
      expect(mcp?.configurable, plan.id).toBeUndefined();
    }
  });
});
