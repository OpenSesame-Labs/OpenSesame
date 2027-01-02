import { isFunction, overlapCast } from "@opensesame/os-domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as sessions from "./identity-session.js";
import * as index from "./index.js";
import { MCP_USAGE, runMcp } from "./mcp-commands.js";

afterEach(() => vi.restoreAllMocks());

function captureWrite(stream: NodeJS.WriteStream) {
  return vi.spyOn(stream, "write").mockReturnValue(true);
}

describe("index barrel", () => {
  it("re-exports the public surface", () => {
    for (const fn of [index.parseArgs, index.helpText, index.runCli]) {
      expect(isFunction(fn)).toBe(true);
    }
    expect(index.SessionFileSchema).toBeDefined();
    expect(index.GlobalFlagsSchema).toBeDefined();
  });
});

describe("bin entrypoint", () => {
  it("shows logout help without touching local state", async () => {
    const read = vi.spyOn(sessions, "loadSession").mockResolvedValue(null);
    const clear = vi.spyOn(sessions, "clearSession").mockResolvedValue();
    const write = captureWrite(process.stdout);
    const fetchImpl = vi.fn<typeof fetch>();
    expect(await index.runCli(["logout", "--help"], { fetchImpl })).toBe(0);
    expect(write).toHaveBeenCalledWith(index.helpText("logout"));
    expect(index.helpText("logout")).not.toContain("vault copy");
    expect(read).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("handles MCP help without starting a server and exits successfully", async () => {
    const write = captureWrite(process.stdout);
    const exit = vi
      .spyOn(process, "exit")
      .mockImplementation(overlapCast(() => undefined));
    const argv = process.argv;
    process.argv = ["node", "opensesame-id", "mcp", "host", "--help"];
    try {
      await import("./bin.js");
    } finally {
      process.argv = argv;
    }
    expect(exit).toHaveBeenCalledWith(0);
    expect(write).toHaveBeenCalledWith(index.helpText("mcp"));
  });
});

describe("opensesame-id mcp", () => {
  it("serves the named server and keeps the process alive", async () => {
    const main = vi.fn(async () => {});
    const load = vi.fn(async () => ({ main }));
    for (const name of ["host", "client"]) {
      await expect(runMcp([name], load)).resolves.toBeUndefined();
    }
    expect(load.mock.calls).toEqual([["host"], ["client"]]);
    expect(main).toHaveBeenCalledTimes(2);
  });

  it("refuses anything else with usage", async () => {
    const write = captureWrite(process.stderr);
    const load = vi.fn();
    for (const args of [[], ["daemon"], ["host", "extra"]]) {
      await expect(runMcp(args, load)).resolves.toBe(2);
    }
    expect(load).not.toHaveBeenCalled();
    expect(write).toHaveBeenCalledWith(`${MCP_USAGE}\n`);
  });

  it("is listed in the help", () => {
    expect(index.helpText()).toContain("mcp host|client");
  });

  // A cold import of both servers' whole module graphs: about a second
  // alone, several under the workspace's parallel test run.
  it("loads the real packages", { timeout: 30_000 }, async () => {
    const host = await import("@opensesame/mcp-host");
    const client = await import("@opensesame/mcp-client");
    expect(host.main).toBeInstanceOf(Function);
    expect(client.main).toBeInstanceOf(Function);
  });
});
