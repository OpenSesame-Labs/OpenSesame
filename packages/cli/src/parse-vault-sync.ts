import type { GlobalFlags, ParsedCommand } from "./parse.js";
import { leftover, takeOption } from "./parse-options.js";

export function parseVaultSync(
  args: string[],
  flags: GlobalFlags,
): ParsedCommand {
  const code = takeOption(args, "--pair");
  leftover(args, "vault sync");
  return code === undefined
    ? { name: "vault-sync", flags }
    : { name: "vault-sync", code, flags };
}
