import { searchPalette } from "../configuration/palette.js";
import { lookupConfigResource } from "../configuration/registry.js";
import { contributionsSnapshot } from "../contributions.js";
import { isSettingsCategory, settingsConfigRoute } from "../crumbs.js";
import { retiredSettingsCategory } from "../settings-aliases.js";
import {
  type AppCommand,
  CLAIM_COMMAND_PATH,
  type InterpretResult,
  JOIN_COMMAND_PATH,
  PAIR_CLI_COMMAND_PATH,
  commandPages,
  commandSections,
} from "./types.js";

const SECTION_ALIASES: ReadonlyArray<{
  path: Extract<AppCommand, { action: "navigate" }>["path"];
  words: readonly string[];
}> = [
  {
    path: "/vault",
    words: ["vault", "passwords", "logins", "accounts", "items"],
  },
  {
    path: "/connections",
    words: ["connections", "connectors", "services"],
  },
  { path: "/access", words: ["access", "grants", "approvals", "sessions"] },
  { path: "/identity", words: ["identity", "account", "sign in", "signin"] },
  {
    path: PAIR_CLI_COMMAND_PATH,
    words: [
      "pair",
      "cli",
      "pair cli",
      "cli pair",
      "pair terminal cli",
      "authorize cli",
    ],
  },
  { path: "/settings", words: ["settings", "prefs", "preferences"] },
  {
    path: CLAIM_COMMAND_PATH,
    words: ["claim", "claims", "drop", "drops"],
  },
  {
    path: JOIN_COMMAND_PATH,
    words: ["join", "join a session"],
  },
];

const FIELD_ALIASES: ReadonlyArray<{
  field: Extract<AppCommand, { action: "copy_field" }>["field"];
  words: readonly string[];
}> = [
  { field: "password", words: ["password", "secret", "pass"] },
  { field: "rest", words: ["rest", "ending", "tail"] },
  { field: "username", words: ["username", "user", "email", "login"] },
  { field: "otp", words: ["otp", "code", "totp", "2fa", "mfa"] },
  { field: "url", words: ["url", "site", "website", "link"] },
];

/** Speech engines add a full stop and cannot pronounce a middle dot. */
function spokenLabel(text: string): string {
  return text
    .toLowerCase()
    .replace(/\s*·\s*/g, " ")
    .replace(/[.!?]$/, "")
    .trim();
}

function parseNavigate(lower: string): AppCommand | null {
  const target = spokenLabel(lower)
    .replace(/^(?:go to|open(?: a)?|show) /, "")
    .replace(/^(.+) settings$/, "settings $1")
    .replace(/^(?:create|add)(?: a| an)?(?: new)? /, "new ");
  const section = SECTION_ALIASES.find((entry) => entry.words.includes(target));
  if (section) return { action: "navigate", path: section.path };
  const pages = [...commandPages(), ...contributionsSnapshot("command-path")];
  const page = pages.find((entry) => spokenLabel(entry.label) === target);
  if (page) return { action: "navigate", path: page.path };
  // A short label is safe only when it describes a single destination.
  const matches = new Set<string>();
  for (const entry of pages) {
    const leaf = entry.label.split("·")[1];
    if (leaf && spokenLabel(leaf) === target) matches.add(entry.path);
  }
  const [only] = matches;
  if (matches.size === 1 && only) return { action: "navigate", path: only };
  return null;
}

function parseCopy(text: string): AppCommand | null {
  const copy = text.match(
    /^(?:copy|get|grab)\s+(password|secret|pass|rest|ending|tail|username|user|email|login|otp|code|totp|2fa|mfa|url|site|website|link)\s+(?:for|of|from)?\s*(.+)$/i,
  );
  if (!copy) return null;
  const fieldWord = copy[1]?.toLowerCase() ?? "";
  const query = (copy[2] ?? "").trim();
  const field = FIELD_ALIASES.find((entry) =>
    entry.words.includes(fieldWord),
  )?.field;
  if (field && query !== "") return { action: "copy_field", query, field };
  return null;
}

function refusePath(): AppCommand {
  return {
    action: "refuse",
    message: "That path is not an editable document.",
  };
}

function parseResourcePath(text: string): AppCommand | null {
  // A settings directory's own file, hidden in the rail but never closed.
  // A retired name (`settings/capabilities/config.yaml`) opens its successor.
  const config = /^\/?settings\/([a-z-]+)\/config\.ya?ml$/.exec(text);
  const named = config?.[1];
  const category =
    named === undefined ? undefined : (retiredSettingsCategory(named) ?? named);
  if (category !== undefined && isSettingsCategory(category)) {
    return {
      action: "open_path",
      path: settingsConfigRoute(category),
      label: `settings/${category}/config.yaml`,
    };
  }
  const lookup = lookupConfigResource(text);
  if (lookup.ok) {
    return { action: "open_path", path: "/settings", label: text };
  }
  if (lookup.reason === "forbidden") return refusePath();
  if (text.includes("/") || text.startsWith(".")) return refusePath();
  return null;
}

function parseOpenOrSearch(text: string): AppCommand | null {
  const open = text.match(/^(?:open|show|find)\s+(.+)$/i);
  if (open) {
    const query = (open[1] ?? "").trim();
    const queryLower = query.toLowerCase();
    const pathCommand = parseResourcePath(query);
    if (pathCommand) return pathCommand;
    if (
      query !== "" &&
      !SECTION_ALIASES.some((s) => s.words.includes(queryLower))
    ) {
      return { action: "open_item", query };
    }
  }
  const search = text.match(/^(?:search|look up|lookup)\s+(.+)$/i);
  if (search) {
    const query = (search[1] ?? "").trim();
    if (query !== "") return { action: "search", query };
  }
  return null;
}

/**
 * The words after `/?` or `/search` while the field holds that verb, so a
 * listing can narrow as they are typed instead of waiting for Enter. `""` is
 * the verb with nothing after it yet; `null` is any other text, and a bare
 * `/?` with no space after it, which is still help.
 */
export function liveSearchOf(raw: string): string | null {
  const match = /^\s*\/(?:search|\?)\s(.*)$/i.exec(raw);
  return match ? (match[1] ?? "").replace(/^\s+/, "") : null;
}

/**
 * Deterministic NL → command. Runs before any model so offline / no-Prompt-API
 * devices still get Discord-style voice control for the common verbs.
 */
export function parseCommand(raw: string): AppCommand | null {
  const text = raw.trim().replace(/\s+/g, " ");
  if (text === "") return null;
  if (text.startsWith("/")) {
    return parseSlash(text) ?? parseResourcePath(text) ?? parsePalette(text);
  }
  const lower = text.toLowerCase();
  if (/^(help|\?|what can you do)\b/.test(lower)) return { action: "help" };
  return (
    parseNavigate(lower) ??
    parseCopy(text) ??
    parseOpenOrSearch(text) ??
    parseResourcePath(text) ??
    parsePalette(text)
  );
}

const SLASH_DESTINATION = /^\/[a-z0-9-]+(?:\?[a-z0-9._=&%-]+)?$/i;

/**
 * `/vault`, `/search …`, `/? …`, `/copy password …`. Sentences stay on the
 * other parsers. A bare `/?` is help; with words after it, `?` is the short
 * name for search, the one the `/` key writes into the field.
 */
function parseSlash(text: string): AppCommand | null {
  const body = text.slice(1).trim();
  if (body === "") return null;
  if (body.toLowerCase() === "help" || body === "?") return { action: "help" };
  return (
    parseCopy(body) ??
    parseSlashSearch(body) ??
    parseSlashOpen(body) ??
    parseSlashDestination(body)
  );
}

function parseSlashSearch(body: string): AppCommand | null {
  const query = /^(?:search|\?)\s+(.+)$/i.exec(body)?.[1]?.trim() ?? "";
  if (query === "") return null;
  return { action: "search", query };
}

function parseSlashOpen(body: string): AppCommand | null {
  const query = /^open\s+(.+)$/i.exec(body)?.[1]?.trim() ?? "";
  if (query === "") return null;
  const pathCommand = parseResourcePath(query);
  if (pathCommand) return pathCommand;
  const section = SECTION_ALIASES.find((entry) =>
    entry.words.includes(query.toLowerCase()),
  );
  if (section) return { action: "navigate", path: section.path };
  return { action: "open_item", query };
}

function parseSlashDestination(body: string): AppCommand | null {
  // Aliases first, so `/pair`, `/cli`, and `/pair cli` resolve before the
  // single-segment slash rule treats them as an unknown path.
  const label = parseNavigate(body.toLowerCase());
  if (label) return label;
  const path = `/${body}`;
  const exact = commandSections().find(
    (section) => section.toLowerCase() === path.toLowerCase(),
  );
  if (exact) return { action: "navigate", path: exact };
  if (!SLASH_DESTINATION.test(path)) return null;
  return { action: "navigate", path };
}

function parsePalette(text: string): AppCommand | null {
  const hits = searchPalette({ query: text });
  const setting = hits.find((hit) => hit.kind === "setting" && hit.href);
  if (!setting?.href) return null;
  return { action: "open_path", path: setting.href, label: setting.label };
}

/**
 * The parser alone: how the command bar reads an utterance when no
 * `command-assist` contribution (the on-device model) is there to ask.
 */
export function readCommand(utterance: string): InterpretResult {
  const trimmed = utterance.trim();
  if (trimmed === "") return { source: "none", reason: "Empty command." };
  const parsed = parseCommand(trimmed);
  return parsed !== null
    ? { source: "parse", command: parsed }
    : {
        source: "none",
        reason: "No match. Try “copy password for …” or “go to vault”.",
      };
}

/**
 * Words that are no command but name something in the vault are a search for
 * it: a person who types "github" is looking for it, not asking a question.
 */
export function orSearch(
  read: InterpretResult,
  utterance: string,
  names: readonly string[],
): InterpretResult {
  const words = utterance.toLowerCase();
  if (read.source !== "none" || words === "") return read;
  return names.some((name) => name.toLowerCase().includes(words))
    ? { source: "parse", command: { action: "search", query: utterance } }
    : read;
}
