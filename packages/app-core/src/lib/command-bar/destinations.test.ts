import { describe, expect, it } from "vitest";
import { navigationPaths } from "../../webmcp/navigation.js";
import { registerContributionForTest } from "../contributions.js";
import { type CommandPorts, executeCommand } from "./execute.js";
import { parseCommand } from "./parse.js";
import {
  type SlashSection,
  slashSections,
  slashSuggestions,
  suggestionKey,
} from "./slash.js";
import { PAIR_CLI_COMMAND_PATH, commandPathAuthorized } from "./types.js";

const pairAliases = ["pair", "cli", "pair cli"];
const pairCommands = pairAliases.map((alias) => `/${alias}`);
const people = { path: "/identity?view=people", label: "Identity · People" };

function expectDestination(utterance: string, path: string) {
  const command = parseCommand(utterance);
  expect(command, utterance).toEqual({ action: "navigate", path });
  return command;
}

describe("typed, spoken and WebMCP navigation", () => {
  it.each([
    ["Go to settings security.", "/settings/security"],
    ["open security settings", "/settings/security"],
    ["show favorites", "/vault?f=favorites"],
    ["all items", "/vault?f=all"],
    ["open trash", "/vault?f=trash"],
    ["New item!", "/vault/new"],
    ["Create a secret.", "/vault/new/secret"],
    ["Add a new file", "/vault/new/file"],
    ["Show files", "/vault?f=file"],
    ["Open vault secrets", "/vault?f=secret"],
    ["/vault/new", "/vault/new"],
    ["/settings/keybindings", "/settings/keybindings"],
    ["Go to vault.", "/vault"],
  ])("opens %s only on an authored route", (utterance, path) => {
    expectDestination(utterance, path);
    expect(commandPathAuthorized(path)).toBe(true);
    expect(navigationPaths()).toContain(path);
  });

  it("offers a typed draft and filter only while the corresponding capability is available", () => {
    const path = "/vault/new/passkey";
    const revoke = registerContributionForTest("item-kind", {
      kind: "passkey",
      label: "Passkey",
      segment: "passkeys",
      order: 20,
    });
    try {
      expectDestination("New passkey", path);
      expect(navigationPaths()).toContain(path);
      expect(navigationPaths()).toContain("/vault?f=passkey");
    } finally {
      revoke();
    }
    expect(navigationPaths()).not.toContain(path);
    expect(commandPathAuthorized(path)).toBe(false);
  });

  it("reads a contributed label aloud and drops it on revocation", () => {
    const { path } = people;
    const revoke = registerContributionForTest("command-path", { ...people });
    try {
      expectDestination("go to identity people", path);
      expectDestination("show people", path);
      expect(navigationPaths()).toContain(path);
    } finally {
      revoke();
    }
    expect(navigationPaths()).not.toContain(path);
    expect(parseCommand("go to identity people")?.action).not.toBe("navigate");
  });
});

async function expectNavigation(path: string, utterances: string[]) {
  const navigated: string[] = [];
  const ports: CommandPorts = {
    navigate: (path) => navigated.push(path),
    copy: async () => "unavailable",
    items: () => [],
    vaultLocked: () => false,
  };
  for (const utterance of utterances) {
    const command = expectDestination(utterance, path);
    const outcome = await executeCommand(command ?? { action: "help" }, ports);
    expect(outcome.ok, utterance).toBe(true);
  }
  expect(navigated).toEqual(utterances.map(() => path));
}

describe("claim ceremony navigation", () => {
  it("opens the claim ceremony, including a drop by that name", async () => {
    const spoken = ["go to claim", "open drop", "open a claim"];
    await expectNavigation("/claim", [...spoken, "/claim", "/drop"]);
  });
});

describe("join navigation", () => {
  it("opens join with a vault already on the device and no capability lease", async () => {
    expect(commandPathAuthorized("/join")).toBe(true);
    const open = ["open join", "open a join", "show join"];
    const join = ["go to join", "join", "join a session"];
    await expectNavigation("/join", [...join, ...open, "/join"]);
    expectDestination("open sessions", "/access");
    expect(parseCommand("open a session")).toEqual({
      action: "open_item",
      query: "a session",
    });
  });
});

describe("parseCommand Pair CLI", () => {
  it("navigates from pair, cli, and their slash forms", () => {
    for (const typed of [...pairAliases, ...pairCommands]) {
      expectDestination(typed, PAIR_CLI_COMMAND_PATH);
    }
  });

  it("refuses the authorize path when Pair CLI is not contributed", () => {
    expect(parseCommand(PAIR_CLI_COMMAND_PATH)).toEqual({
      action: "refuse",
      message: "That path is not an editable document.",
    });
  });
});

const primary = [
  { path: "/vault", label: "Vault" },
  { path: "/settings", label: "Settings" },
];
const ceremonies = [
  { path: "/claim", label: "Claim" },
  { path: "/join", label: "Join" },
];
const wallet = { path: "/wallet", label: "Wallet" };

function suggestionsFor(sections: readonly SlashSection[]) {
  return (typed: string, names: string[] = []) =>
    slashSuggestions(typed, sections, names);
}
const suggest = suggestionsFor([...primary, wallet, people]);

describe("slashSuggestions", () => {
  it("lists destinations and verbs when the field is just a slash", () => {
    const rows = suggest("/");
    expect(rows.map((row) => row.insert.trim())).toEqual([
      "/vault",
      "/settings",
      "/help",
      "/search",
      "/open",
      "/copy password",
      "/wallet",
      "/identity?view=people",
    ]);
    expect(rows.find((row) => row.insert === "/vault")?.run).toBe(true);
    expect(rows.find((row) => row.insert === "/search ")?.run).toBe(false);
  });

  it("narrows by the typed command", () => {
    const rows = suggest("/w", ["Wifi"]);
    expect(rows.map((row) => row.label)).toEqual(["Wallet"]);
    expect(suggest("/copy p").map((row) => row.insert)).toEqual([
      "/copy password ",
    ]);
  });

  it("completes item names after open/copy, never a secret", () => {
    const rows = suggest("/open g", ["GitHub", "Google", "Bank"]);
    expect(rows.map((row) => row.insert)).toEqual([
      "/open GitHub",
      "/open Google",
    ]);
    expect(
      rows.every((row) => row.label === row.insert.slice("/open ".length)),
    ).toBe(true);
    expect(JSON.stringify(rows)).not.toContain("password");
  });

  it("answers `/?` as search, and offers no names after it: the listing is the completion", () => {
    expect(suggest("/?").map((row) => row.id)).toEqual(["search"]);
    for (const typed of ["/? g", "/search g", "/? "]) {
      expect(suggest(typed, ["GitHub", "Bank"])).toEqual([]);
    }
  });

  it("canonicalizes a copy-field alias before naming items", () => {
    const rows = suggest("/copy pass ", ["GitHub"]);
    expect(rows).toEqual([
      {
        id: "copy-password:0:GitHub",
        insert: "/copy password GitHub",
        label: "GitHub",
        run: true,
      },
    ]);
  });

  it("says nothing for an ordinary sentence", () => {
    expect(suggest("go to vault", ["GitHub"])).toEqual([]);
  });

  it("offers the claim ceremony, and /drop as its alias", () => {
    const core = suggestionsFor(slashSections([]));
    for (const { path: insert, label } of ceremonies) {
      expect(core("/").map((row) => row.insert.trim())).toContain(insert);
      expect(core(insert)[0]).toMatchObject({ insert, label, run: true });
    }
    expect(core("/drop").map((row) => row.insert)).toEqual(["/claim"]);
  });

  it("offers Pair CLI for /pair, /cli, and /pair cli while that path is listed", () => {
    const pairDestination = { path: PAIR_CLI_COMMAND_PATH, label: "Pair CLI" };
    const listed = suggestionsFor(slashSections([pairDestination]));
    const pair = {
      id: `go:${PAIR_CLI_COMMAND_PATH}`,
      insert: PAIR_CLI_COMMAND_PATH,
      label: "Pair CLI",
      run: true,
    };
    for (const typed of pairCommands) {
      expect(listed(typed)).toEqual([pair]);
    }
    expect(listed("pair")).toEqual([]);
    expect(listed("cli")).toEqual([]);
    expect(slashSuggestions("/pair", slashSections([]), [])).toEqual([]);
  });
});

describe("slashSections", () => {
  it("keeps the core destinations and drops a path the plan refuses", () => {
    const rows = slashSections(
      [wallet, { path: "/vault", label: "Vault again" }],
      (path) => path !== "/wallet",
    );
    expect(rows).toEqual([...primary, ...ceremonies]);
  });
});

describe("suggestionKey", () => {
  const rows = suggest("/");

  it("moves, accepts, and closes only while the list is open", () => {
    for (const [key, open, index, action] of [
      ["ArrowDown", true, 0, { type: "move", index: 1 }],
      ["ArrowUp", true, 0, { type: "move", index: rows.length - 1 }],
      ["Enter", true, 2, { type: "accept", suggestion: rows[2] }],
      ["Escape", true, 0, { type: "close" }],
      ["Enter", false, 0, { type: "none" }],
    ] as const) {
      expect(suggestionKey(key, open, rows, index), key).toEqual(action);
    }
  });
});
