import type { VaultItem } from "@opensesame/vault-core";
import { describe, expect, it, vi } from "vitest";
import { pepperedAccount, plainAccount } from "../account.test-support.js";
import { type CommandPorts, executeCommand } from "./execute.js";

const portsFor = (
  items: readonly VaultItem[],
  copied: string[],
): CommandPorts => ({
  navigate: () => undefined,
  copy: async (value) => {
    copied.push(value);
    return "copied";
  },
  items: () => items,
  vaultLocked: () => false,
});

it("reports only a successful whole password copy with no clipboard or item data", async () => {
  const item = plainAccount("Mail", "demo", { username: "user" });
  const onPasswordCopied = vi.fn();
  const ports = { ...portsFor([item], []), onPasswordCopied };
  const command = {
    action: "copy_field",
    query: "Mail",
    field: "password",
  } as const;
  await executeCommand(command, { ...ports, copy: async () => "unavailable" });
  await executeCommand({ ...command, field: "username" }, ports);
  await executeCommand(command, { ...ports, vaultLocked: () => true });
  const split = {
    ...ports,
    items: () => [pepperedAccount("Mail", "abcdef", "-2")],
  };
  await executeCommand(command, split);
  await executeCommand({ ...command, field: "rest" }, split);
  expect(onPasswordCopied).not.toHaveBeenCalled();
  await executeCommand(command, ports);
  expect(onPasswordCopied.mock.calls).toEqual([[]]);
});

describe("executeCommand copy_field for an account with no password", () => {
  it("copies an API key's header line when the account has no password, and says nothing is there for an empty one", async () => {
    const base = plainAccount("Billing", "unused");
    const keyed = (key: string): VaultItem => ({
      ...base,
      methods: [{ id: "k", type: "api-key", key, header: "X-Api-Key" }],
    });
    const copied: string[] = [];
    const onPasswordCopied = vi.fn();
    const done = await executeCommand(
      { action: "copy_field", field: "password", query: "bill" },
      { ...portsFor([keyed("ak_9")], copied), onPasswordCopied },
    );
    expect(onPasswordCopied).not.toHaveBeenCalled();
    expect(done).toEqual({ ok: true, message: "Copied password for Billing" });
    expect(copied).toEqual(["X-Api-Key: ak_9"]);

    const none = await executeCommand(
      { action: "copy_field", field: "password", query: "bill" },
      portsFor([keyed("")], copied),
    );
    expect(none).toEqual({
      ok: false,
      message: "Billing has no password to copy.",
    });
    const rest = await executeCommand(
      { action: "copy_field", field: "rest", query: "bill" },
      portsFor([keyed("ak_9")], copied),
    );
    expect(rest.ok).toBe(false);
    expect(copied).toEqual(["X-Api-Key: ak_9"]);
  });
});

describe("executeCommand › search", () => {
  it("lists everything, narrowed to the query, so a phone lands on a list", async () => {
    const navigate = vi.fn();
    const outcome = await executeCommand(
      { action: "search", query: "git hub" },
      {
        navigate,
        copy: vi.fn(),
        items: () => [],
        vaultLocked: () => false,
      },
    );
    expect(navigate).toHaveBeenCalledWith("/vault?f=all&q=git%20hub");
    expect(outcome).toEqual({ ok: true, message: "Searching for “git hub”" });
  });
});
