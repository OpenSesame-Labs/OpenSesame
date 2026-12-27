#!/usr/bin/env node
import { helpRequest } from "./cli-help.js";
import { runMcp } from "./mcp-commands.js";
import { emitHelp } from "./output.js";

const argv = process.argv.slice(2);
async function main(): Promise<number | undefined> {
  const help = helpRequest(argv);
  if (help) {
    emitHelp(help.topic);
    return 0;
  }
  // MCP keeps the process alive on its transport.
  if (argv[0] === "mcp") return runMcp(argv.slice(1));
  const { runCli } = await import("./run.js");
  return runCli(argv);
}
const code = await main();
if (code !== undefined) process.exit(code);
