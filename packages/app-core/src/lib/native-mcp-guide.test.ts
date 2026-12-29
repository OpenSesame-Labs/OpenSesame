import { describe, expect, it } from "vitest";
import { connectPlan, connectPlans } from "./connect-plan.js";
import { readDeviceRows } from "./device-connector-records.js";
import { updateNativeConnector } from "./native-connector-store.js";
import {
  nativeMcpConnectorDriver as driver,
  nativeMcpUnavailableReason,
  supportsNativeMcpProvider as supports,
  verifyNativeMcpConnector as verify,
} from "./native-mcp-connectors.js";
import {
  advertisedTool,
  mcpConnectorFixture as fixture,
  installNativeMcpConnectorTests,
} from "./native-mcp-connectors.test-support.js";
import {
  nativeMcpInputGuide as guide,
  NATIVE_MCP_GUIDE_MAX_BYTES as limit,
} from "./native-mcp-guide.js";
import { MCP_CLASSIFICATION } from "./native-mcp-profile.js";
import type { NativeMcpTool } from "./native-mcp-protocol.js";
import { requireNativeMcpRecord } from "./native-mcp-records.js";
import { nativeOAuthGuard } from "./native-oauth-session.js";

installNativeMcpConnectorTests();

describe("compiled public MCP browser availability", () => {
  const unsupported = `alchemy asana biorender box candid coda crossbeam egnyte
    g2 gusto hugging-face make mem0 miro oreilly pagerduty planetscale
    reclaim-ai supabase vercel xero zoominfo ticket-tailor vantage`.split(
    /\s+/,
  );
  it.each(unsupported)(
    "refuses incomplete or confidential %s before offering consent",
    (id) => {
      expect(
        connectPlan(id)?.methods.some((method) => method.kind === "mcp"),
      ).toBe(true);
      expect(supports(id)).toBe(false);
      expect(nativeMcpUnavailableReason(id)).toMatch(/public|browser/);
    },
  );
  it("direct configuration rejects a confidential provider before creating a sealed record", async () => {
    await expect(fixture({ providerId: "asana" })).rejects.toThrow(
      "public clients without a client secret",
    );
    expect(readDeviceRows()).toHaveLength(0);
  });
  it("admits every complete public tuple while preserving actual registration choices", () => {
    expect(connectPlans().filter((plan) => supports(plan.id))).toHaveLength(71);
    for (const id of ["adobe", "notion"]) expect(supports(id), id).toBe(true);
    for (const id of ["stripe", "unknown-provider"])
      expect(supports(id), id).toBe(false);
  });
});

describe("MCP operator JSON arguments", () => {
  async function expectRefusal(
    input: string,
    message: string,
    name = advertisedTool.name,
    code = "arguments",
  ) {
    const { id, requests, methods } = await fixture();
    await verify(id);
    const before = requests.length;
    const call = driver.invoke(id, `mcp.tool:${name}`, { arguments: input });
    await expect(call).rejects.toMatchObject({ code, message });
    expect(methods).not.toContain("tools/call");
    return requests.length - before;
  }

  it.each(['{"query":', "[]", "null", '"search"'])(
    "explains invalid JSON objects without any provider HTTP for %s",
    async (input) => {
      const message = "Enter valid JSON object arguments for this tool.";
      expect(await expectRefusal(input, message)).toBe(0);
    },
  );

  // Valid objects can trigger tool discovery before the driver refuses the call.
  it("explains missing advertised fields without dispatching a tool mutation", async () => {
    await expectRefusal(
      "{}",
      "Enter arguments that match this tool’s advertised input schema.",
    );
  });

  it("preserves the separate unknown advertised tool refusal", async () => {
    await expectRefusal(
      "{}",
      "Select a tool advertised by this MCP server.",
      "invented",
      "tool",
    );
  });
});

const schema = {
  type: "object",
  properties: {
    query: { type: "string", minLength: 1 },
    filter: {
      type: "object",
      properties: {
        published: { type: "boolean" },
        limit: { type: "integer", minimum: 1 },
      },
      required: ["published"],
      additionalProperties: false,
    },
  },
  required: ["query", "filter"],
  additionalProperties: false,
} satisfies NativeMcpTool["inputSchema"];

describe("actual MCP argument guidance", () => {
  it("exposes exact required names, nested types and constraints from actual SDK discovery", async () => {
    const provider = await fixture({ inputSchema: schema });
    await verify(provider.id);
    const result = await driver.invoke(provider.id, "mcp.tools.list", {});
    expect(result.items[0]?.id).toBe("provider.search");
    expect(JSON.parse(result.items[0]?.inputSchema ?? "null")).toEqual(schema);
    expect(result.items[0]?.inputSchema).toContain('"published"');
    expect(provider.methods).toContain("tools/list");
  });
  it("refuses oversized actual guides rather than truncating or inventing argument rules", async () => {
    const actual = { ...schema, $comment: "x".repeat(limit) };
    const provider = await fixture({ inputSchema: actual });
    await expect(verify(provider.id)).rejects.toMatchObject({
      code: "schema-limits",
    });
    expect(() => guide(actual)).toThrow();
  });
  it("counts UTF-8 bytes rather than characters", () => {
    const actual = { ...schema, $comment: "🔒".repeat(9_000) };
    expect(JSON.stringify(actual).length).toBeLessThan(limit);
    expect(() => guide(actual)).toThrow();
  });
  it("never exposes a nested schema that reflects a known private credential", async () => {
    const secret = "known-private-mcp-credential";
    const provider = await fixture({
      inputSchema: {
        ...schema,
        properties: {
          ...schema.properties,
          credential: { type: "string", description: secret },
        },
      },
    });
    const record = requireNativeMcpRecord(provider.id);
    await updateNativeConnector(
      provider.id,
      nativeOAuthGuard(record),
      MCP_CLASSIFICATION,
      (current) => {
        current.privateState.credentials.mcp_client = JSON.stringify({
          client_id: "issued-public-client",
          client_secret: secret,
          token_endpoint_auth_method: "none",
        });
        return current;
      },
    );
    await verify(provider.id);
    await expect(
      driver.invoke(provider.id, "mcp.tools.list", {}),
    ).rejects.toMatchObject({ code: "response" });
  });
});
