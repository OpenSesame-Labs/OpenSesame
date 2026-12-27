import { isFunction, overlapCast } from "@opensesame/os-domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as sessions from "./identity-session.js";
import * as index from "./index.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("index barrel", () => {
  it("re-exports the public surface", () => {
    expect(isFunction(index.parseArgs)).toBe(true);
    expect(isFunction(index.helpText)).toBe(true);
    expect(isFunction(index.runCli)).toBe(true);
    expect(index.SessionFileSchema).toBeDefined();
    expect(index.GlobalFlagsSchema).toBeDefined();
  });
});

describe("bin entrypoint", () => {
  it("shows logout help without touching local state", async () => {
    const read = vi.spyOn(sessions, "loadSession").mockResolvedValue(null);
    const clear = vi
      .spyOn(sessions, "clearSession")
      .mockResolvedValue(undefined);
    const write = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true);
    const fetchImpl = vi.fn<typeof fetch>();
    expect(await index.runCli(["logout", "--help"], { fetchImpl })).toBe(0);
    expect(write).toHaveBeenCalledWith(index.helpText("logout"));
    expect(index.helpText("logout")).not.toContain("vault copy");
    expect(read).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("handles MCP help without starting a server and exits successfully", async () => {
    const write = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true);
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
