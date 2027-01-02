import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { main } from "./server.js";
import { connectStdio } from "./transports/stdio.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

async function expectStdio(server: McpServer, start: () => Promise<void>) {
  const connect = vi.spyOn(server, "connect").mockResolvedValue();
  await start();
  expect(connect).toHaveBeenCalledOnce();
  expect(connect.mock.calls[0]?.[0]).toBeInstanceOf(StdioServerTransport);
}

describe("mcp-host entrypoint", () => {
  it("boots: registers tools and connects stdio without throwing", async () => {
    vi.stubEnv("OPENSESAME_TELEMETRY_KEY", undefined);
    vi.stubEnv("OPENSESAME_MCP_TRANSPORT", undefined);
    await expectStdio(McpServer.prototype, main);
  }, 15_000);
});

describe("connectStdio", () => {
  it("hands the server a stdio transport to connect", async () => {
    const server = new McpServer({ name: "test", version: "0.0.0" });
    await expectStdio(server, () => connectStdio(server));
  });
});
