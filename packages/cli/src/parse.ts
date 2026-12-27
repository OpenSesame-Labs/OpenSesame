import { endpointAddress } from "@opensesame/os-domain";
import { z } from "zod";
import { type HelpRequest, helpRequest } from "./cli-help.js";
import {
  type ParityCommand,
  parseParity,
  toggle as takeFlag,
} from "./parity-parse.js";
import { leftover, positional, takeOption } from "./parse-options.js";
import {
  type CanaryCliCommand,
  parseVaultCanary,
} from "./parse-vault-canary.js";
import {
  type RetiredCliCommand,
  parseVaultRetired,
} from "./parse-vault-retired.js";
import { parseVaultSync } from "./parse-vault-sync.js";
import {
  type PasswordResetCommand,
  parsePasswordReset,
} from "./password-reset-parse.js";
import { type SessionCommand, parseSession } from "./session-parse.js";

export const GlobalFlagsSchema = z.object({
  json: z.boolean().default(false),
  issuer: z.string().url().optional(),
  api: z.string().url().optional(),
  clientId: z.string().optional(),
});

export type GlobalFlags = z.infer<typeof GlobalFlagsSchema>;

export type ParsedCommand =
  | CanaryCliCommand
  | RetiredCliCommand
  | ParityCommand
  | PasswordResetCommand
  | SessionCommand
  | HelpRequest
  | { name: "version"; flags: GlobalFlags }
  | {
      name: "canary-serve";
      pairingFile: string;
      stateDirectory: string;
      flags: GlobalFlags;
    }
  | {
      name: "login";
      mode: "device" | "loopback" | "anonymous" | "auto";
      qrPreference: "auto" | "on" | "off";
      flags: GlobalFlags;
    }
  | { name: "auth-status"; flags: GlobalFlags }
  | { name: "logout"; flags: GlobalFlags }
  | { name: "whoami"; flags: GlobalFlags }
  | {
      name: "project-create";
      temporary: boolean;
      projectName: string;
      flags: GlobalFlags;
    }
  | {
      name: "claim-poll";
      claimId: string;
      claimToken: string;
      flags: GlobalFlags;
    }
  | {
      name: "agent-init";
      anonymous: boolean;
      displayName: string;
      flags: GlobalFlags;
    }
  | { name: "host-health"; hostUrl: string; flags: GlobalFlags }
  | { name: "host-discover"; hostUrl: string; flags: GlobalFlags }
  | { name: "vault-verify"; file: string; flags: GlobalFlags }
  | { name: "vault-ls"; file: string; flags: GlobalFlags }
  | { name: "vault-list"; flags: GlobalFlags }
  | {
      name: "vault-new";
      kind: string;
      itemName: string;
      username?: string;
      flags: GlobalFlags;
    }
  | { name: "vault-import"; file: string; flags: GlobalFlags }
  | { name: "vault-export"; out?: string; flags: GlobalFlags }
  | {
      name: "vault-set";
      query: string;
      itemName?: string;
      username?: string;
      secret: boolean;
      flags: GlobalFlags;
    }
  | {
      name: "vault-copy";
      query: string;
      field: "secret" | "rest" | "username";
      flags: GlobalFlags;
    }
  | { name: "vault-share"; query: string; flags: GlobalFlags }
  | { name: "vault-sync"; code?: string; flags: GlobalFlags };

function parseGlobalFlags(args: string[]): GlobalFlags {
  const json = takeFlag(args, "--json");
  const issuer = takeOption(args, "--issuer");
  const api = takeOption(args, "--api");
  const clientId = takeOption(args, "--client-id");
  const parsed = GlobalFlagsSchema.safeParse({
    json,
    ...(issuer !== undefined ? { issuer } : undefined),
    ...(api !== undefined ? { api } : undefined),
    ...(clientId !== undefined ? { clientId } : undefined),
  });

  if (!parsed.success) {
    const option = parsed.error.issues[0]?.path[0];
    throw new Error(
      `--${option === "api" ? "api" : "issuer"} requires a valid URL.`,
    );
  }
  return parsed.data;
}

export function parseArgs(argv: string[]): ParsedCommand {
  const help = helpRequest(argv);
  if (help) return help;
  const args = [...argv];
  const separator = args.indexOf("--");
  const trailing = separator < 0 ? [] : args.splice(separator);
  const flags = parseGlobalFlags(args);
  args.push(...trailing);
  const cmd = args.shift() ?? "help";
  const parity = parseParity(cmd, args, flags);
  if (parity) return parity;

  if (cmd === "help") return { name: "help" };

  if (cmd === "version" || cmd === "--version" || cmd === "-v") {
    leftover(args, "version");
    return { name: "version", flags };
  }

  if (cmd === "login") return parseLogin(args, flags);

  if (cmd === "auth" && args[0] === "status") {
    args.shift();
    leftover(args, "auth status");
    return { name: "auth-status", flags };
  }

  if (cmd === "logout" || cmd === "whoami") {
    leftover(args, cmd);
    return { name: cmd, flags };
  }

  if (cmd === "project" && args[0] === "create") {
    args.shift();
    const temporary = takeFlag(args, "--temporary");
    const nameOpt =
      takeOption(args, "--name") ?? positional(args) ?? "tmp-project";
    leftover(args, "project create");
    return {
      name: "project-create",
      temporary,
      projectName: nameOpt,
      flags,
    };
  }

  if (cmd === "claim" && args[0] === "poll") {
    args.shift();
    const token = takeOption(args, "--token");
    const claimId = takeOption(args, "--id") ?? positional(args);
    if (!claimId) throw new Error("claim poll requires claim id");
    // Claim state is only readable with the claim bearer (osc_clm_…).
    const claimToken =
      token ?? process.env.OPENSESAME_CLAIM_TOKEN ?? positional(args);
    if (!claimToken) {
      throw new Error(
        "claim poll requires the claim token (--token osc_clm_… or OPENSESAME_CLAIM_TOKEN)",
      );
    }
    leftover(args, "claim poll");
    return { name: "claim-poll", claimId, claimToken, flags };
  }

  if (cmd === "agent" && args[0] === "init") {
    args.shift();
    const anonymous = takeFlag(args, "--anonymous");
    const displayName =
      takeOption(args, "--name") ?? positional(args) ?? "anonymous-agent";
    leftover(args, "agent init");
    return { name: "agent-init", anonymous, displayName, flags };
  }

  if (cmd === "host" && (args[0] === "health" || args[0] === "discover")) {
    const verb = args.shift();
    const hostUrl =
      takeOption(args, "--host") ?? endpointAddress("host", process.env);
    leftover(args, `host ${verb}`);
    const name = verb === "health" ? "host-health" : "host-discover";
    return { name, hostUrl, flags };
  }

  if (cmd === "security") return parseSecurity(args, flags);
  if (cmd === "password-reset") return parsePasswordReset(args, flags);
  if (cmd === "vault") return parseVault(args, flags);
  // session [<link>] list | invoke <connection> <operation>  (ADR 0196)
  if (cmd === "session") return parseSession(args, flags);

  throw new Error(`Unknown command: ${cmd}. Run opensesame-id --help.`);
}

/** `login` is the pre-ADR 0172 name of `account`; it is still accepted as input. */
const ITEM_KINDS = new Set(["account", "login", "secret", "note", "card"]);

function parseVaultFile(
  verb: "verify" | "ls",
  args: string[],
  flags: GlobalFlags,
): ParsedCommand {
  const file = positional(args);
  if (!file) throw new Error(`vault ${verb} requires a vault file`);
  leftover(args, `vault ${verb}`);
  const name = verb === "verify" ? "vault-verify" : "vault-ls";
  return { name, file, flags };
}

function parseVaultImport(args: string[], flags: GlobalFlags): ParsedCommand {
  const file = positional(args);
  if (!file) throw new Error("vault import requires a file");
  leftover(args, "vault import");
  return { name: "vault-import", file, flags };
}

function parseVaultExport(args: string[], flags: GlobalFlags): ParsedCommand {
  const out = takeOption(args, "--out");
  leftover(args, "vault export");
  if (out === undefined) return { name: "vault-export", flags };
  return { name: "vault-export", out, flags };
}

function parseVaultShare(args: string[], flags: GlobalFlags): ParsedCommand {
  const query = positional(args);
  if (!query) throw new Error("vault share requires an item name or id");
  leftover(args, "vault share");
  return { name: "vault-share", query, flags };
}

function parseVaultList(args: string[], flags: GlobalFlags): ParsedCommand {
  leftover(args, "vault list");
  return { name: "vault-list", flags };
}

function parseVault(args: string[], flags: GlobalFlags): ParsedCommand {
  const verb = args.shift() ?? "";
  switch (verb) {
    case "verify":
      return parseVaultFile("verify", args, flags);
    case "ls":
      return parseVaultFile("ls", args, flags);
    case "list":
      return parseVaultList(args, flags);
    case "new":
      return parseVaultNew(args, flags);
    case "import":
      return parseVaultImport(args, flags);
    case "export":
      return parseVaultExport(args, flags);
    case "set":
      return parseVaultSet("set", args, flags);
    case "edit":
      return parseVaultSet("edit", args, flags);
    case "copy":
      return parseVaultCopy(args, flags);
    case "share":
      return parseVaultShare(args, flags);
    case "canary":
      return parseVaultCanary(args, flags);
    case "retired":
      return parseVaultRetired(args, flags);
    case "sync":
      return parseVaultSync(args, flags);
    default:
      throw new Error(`Unknown command: vault ${verb}`);
  }
}

function parseVaultNew(args: string[], flags: GlobalFlags): ParsedCommand {
  const word = args.shift();
  const itemName = takeOption(args, "--name");
  const username = takeOption(args, "--username");
  if (!word || !itemName) {
    throw new Error("vault new requires <kind> and --name");
  }
  if (!ITEM_KINDS.has(word)) {
    throw new Error("vault new kind must be account, secret, note, or card");
  }
  const kind = word === "login" ? "account" : word;
  leftover(args, "vault new");
  if (username === undefined) {
    return { name: "vault-new", kind, itemName, flags };
  }
  return { name: "vault-new", kind, itemName, username, flags };
}

function parseVaultSet(
  verb: string,
  args: string[],
  flags: GlobalFlags,
): ParsedCommand {
  const query = positional(args);
  const itemName = takeOption(args, "--name");
  const username = takeOption(args, "--username");
  const secret = takeFlag(args, "--secret");
  if (!query) throw new Error(`vault ${verb} requires an item name or id`);
  if (itemName === undefined && username === undefined && !secret) {
    throw new Error(`vault ${verb} needs --name, --username, or --secret`);
  }
  leftover(args, `vault ${verb}`);
  if (itemName !== undefined && username !== undefined) {
    return { name: "vault-set", query, itemName, username, secret, flags };
  }
  if (itemName !== undefined) {
    return { name: "vault-set", query, itemName, secret, flags };
  }
  if (username !== undefined) {
    return { name: "vault-set", query, username, secret, flags };
  }
  return { name: "vault-set", query, secret, flags };
}

function parseVaultCopy(args: string[], flags: GlobalFlags): ParsedCommand {
  const query = positional(args);
  const fieldWord = takeOption(args, "--field") ?? "secret";
  if (!query) throw new Error("vault copy requires an item name or id");
  if (
    fieldWord !== "secret" &&
    fieldWord !== "rest" &&
    fieldWord !== "username"
  ) {
    throw new Error("vault copy --field must be secret, rest or username");
  }
  leftover(args, "vault copy");
  return { name: "vault-copy", query, field: fieldWord, flags };
}

export const SessionFileSchema = z.object({
  accessToken: z.string(),
  refreshToken: z.string().optional(),
  idToken: z.string().optional(),
  expiresAt: z.number().optional(),
  issuer: z.string().url(),
  clientId: z.string(),
  /** Guest (provisional) session: claimable later, principal id preserved. */
  anonymous: z.boolean().optional(),
  principalId: z.string().optional(),
});
export type SessionFile = z.infer<typeof SessionFileSchema>;

export { helpText } from "./cli-help.js";

function parseLogin(args: string[], flags: GlobalFlags): ParsedCommand {
  const device = takeFlag(args, "--device");
  const loopback = takeFlag(args, "--loopback");
  const noBrowser = takeFlag(args, "--no-browser");
  const anonymous = takeFlag(args, "--anonymous") || takeFlag(args, "--guest");
  const qr = takeFlag(args, "--qr");
  const noQr = takeFlag(args, "--no-qr");
  leftover(args, "login");
  let mode: "device" | "loopback" | "anonymous" | "auto" = "auto";
  if (anonymous) mode = "anonymous";
  else if (device || noBrowser) mode = "device";
  else if (loopback) mode = "loopback";
  let qrPreference: "auto" | "on" | "off" = "auto";
  if (noQr) qrPreference = "off";
  else if (qr) qrPreference = "on";
  return { name: "login", mode, qrPreference, flags };
}

function parseSecurity(args: string[], flags: GlobalFlags): ParsedCommand {
  if (args.shift() !== "canary" || args.shift() !== "serve")
    throw new Error("Unknown security command.");
  const pairingFile = takeOption(args, "--pairing");
  const stateDirectory = takeOption(args, "--state");
  if (!pairingFile || !stateDirectory)
    throw new Error("Canary service requires --pairing and --state.");
  leftover(args, "security canary serve");
  return { name: "canary-serve", pairingFile, stateDirectory, flags };
}
