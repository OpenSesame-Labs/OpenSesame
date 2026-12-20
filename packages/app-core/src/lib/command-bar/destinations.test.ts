import { describe, expect, it } from "vitest";
import { navigationPaths } from "../../webmcp/navigation.js";
import { registerContributionForTest } from "../contributions.js";
import { type CommandPorts, executeCommand } from "./execute.js";
import { parseCommand } from "./parse.js";
import { PAIR_CLI_COMMAND_PATH, commandPathAuthorized } from "./types.js";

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
    expect(parseCommand(utterance)).toEqual({ action: "navigate", path });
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
      expect(parseCommand("New passkey")).toEqual({ action: "navigate", path });
      expect(navigationPaths()).toContain(path);
      expect(navigationPaths()).toContain("/vault?f=passkey");
    } finally {
      revoke();
    }
    expect(navigationPaths()).not.toContain(path);
    expect(commandPathAuthorized(path)).toBe(false);
  });

  it("reads a contributed label aloud and drops it on revocation", () => {
    const path = "/identity?view=people";
    const revoke = registerContributionForTest("command-path", {
      path,
      label: "Identity · People",
    });
    try {
      expect(parseCommand("go to identity people")).toEqual({
        action: "navigate",
        path,
      });
      expect(parseCommand("show people")).toEqual({ action: "navigate", path });
      expect(navigationPaths()).toContain(path);
    } finally {
      revoke();
    }
    expect(navigationPaths()).not.toContain(path);
    expect(parseCommand("go to identity people")?.action).not.toBe("navigate");
  });
});

function ports(navigated: string[]): CommandPorts {
  return {
    navigate: (path) => {
      navigated.push(path);
    },
    copy: async () => "unavailable",
    items: () => [],
    vaultLocked: () => false,
  };
}

describe("claim ceremony navigation", () => {
  it("opens the claim ceremony, including a drop by that name", async () => {
    const navigated: string[] = [];
    for (const utterance of [
      "go to claim",
      "open drop",
      "open a claim",
      "/claim",
      "/drop",
    ]) {
      const command = parseCommand(utterance);
      expect(command, utterance).toEqual({
        action: "navigate",
        path: "/claim",
      });
      const outcome = await executeCommand(
        command ?? { action: "help" },
        ports(navigated),
      );
      expect(outcome.ok, utterance).toBe(true);
    }
    expect(navigated).toEqual([
      "/claim",
      "/claim",
      "/claim",
      "/claim",
      "/claim",
    ]);
  });
});

describe("join navigation", () => {
  it("opens join with a vault already on the device and no capability lease", async () => {
    expect(commandPathAuthorized("/join")).toBe(true);
    const navigated: string[] = [];
    for (const utterance of [
      "go to join",
      "join",
      "join a session",
      "open join",
      "open a join",
      "show join",
      "/join",
    ]) {
      const command = parseCommand(utterance);
      expect(command, utterance).toEqual({
        action: "navigate",
        path: "/join",
      });
      const outcome = await executeCommand(
        command ?? { action: "help" },
        ports(navigated),
      );
      expect(outcome.ok, utterance).toBe(true);
    }
    expect(navigated).toEqual([
      "/join",
      "/join",
      "/join",
      "/join",
      "/join",
      "/join",
      "/join",
    ]);
    expect(parseCommand("open sessions")).toEqual({
      action: "navigate",
      path: "/access",
    });
    expect(parseCommand("open a session")).toEqual({
      action: "open_item",
      query: "a session",
    });
  });
});

describe("parseCommand Pair CLI", () => {
  it("navigates from pair, cli, and their slash forms", () => {
    for (const typed of [
      "pair",
      "cli",
      "pair cli",
      "/pair",
      "/cli",
      "/pair cli",
    ]) {
      expect(parseCommand(typed)).toEqual({
        action: "navigate",
        path: PAIR_CLI_COMMAND_PATH,
      });
    }
  });

  it("refuses the authorize path when Pair CLI is not contributed", () => {
    expect(parseCommand(PAIR_CLI_COMMAND_PATH)).toEqual({
      action: "refuse",
      message: "That path is not an editable document.",
    });
  });
});
