import { registerContributionForTest } from "@opensesame/app-core/lib/contributions.js";
import { screen, within } from "@testing-library/react";
import { expect } from "vitest";
import {
  IMPORT_COMMAND,
  TYPE_EXPORT_COMMAND,
} from "../../modules/vault.interop-formats/runtime.js";

/**
 * Import, and a type's own Import and Export, are the `vault.interop-formats`
 * capability's keys. A suite that checks the path strip imports this file, so
 * they are registered here exactly as that capability's runtime registers
 * them, for the whole suite.
 */
registerContributionForTest("vault-command", IMPORT_COMMAND);
registerContributionForTest("vault-command", TYPE_EXPORT_COMMAND);

/**
 * The list's strip keeps New item in every list state, an icon key with a name
 * and a tooltip at the top of the pane. The whole vault's Import and Export
 * are not the list's: they sit beside the vault's name and lock in the header.
 */
export function expectVaultCommands() {
  const bar = screen.getByRole("group", { name: "Vault commands" });
  const commands = within(bar);
  const create = commands.getByRole("link", { name: "New item" });
  expect(create.textContent).toBe("");
  expect(create.querySelector("svg")).not.toBeNull();
  expect(create.getAttribute("title")).toBeTruthy();
  for (const name of [
    "Import into vault",
    "Export vault",
    "Import items",
    "Export items",
  ]) {
    expect(commands.queryByRole("button", { name })).toBeNull();
  }
  expect(bar.closest(".vtree")?.firstElementChild?.contains(bar)).toBe(true);
}
