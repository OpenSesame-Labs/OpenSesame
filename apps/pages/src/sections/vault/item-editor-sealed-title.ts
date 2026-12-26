/**
 * The title a save actually seals, including a name derived after path
 * resolution. `example.com/ada` is that title, not a folder plus a leaf.
 */

import { FIELD_LIMITS } from "@opensesame/app-core/lib/vault/field-limits.js";
import {
  type VaultItem,
  resolveAccountSaveName,
  resolveSaveName,
} from "@opensesame/vault-core";

export function editorSealedTitle(
  draft: VaultItem,
  typedName: string,
  accountNameExplicit = false,
): string {
  if (draft.kind === "account") {
    return (
      resolveAccountSaveName(draft, accountNameExplicit, typedName) ?? typedName
    );
  }
  if (!typedName.trim()) return resolveSaveName(draft, false, "") ?? typedName;
  return typedName;
}

/** Path refusals for a title `locate` did not see. */
export function refuseUnlocatedTitle(name: string): void {
  if (name.length > FIELD_LIMITS.name) {
    throw new Error(`A name can be at most ${FIELD_LIMITS.name} characters.`);
  }
  if (
    name.endsWith("/") ||
    name.includes("\\") ||
    [...name].some(
      (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
    )
  ) {
    throw new Error(
      "End the path with an item name, not a slash or control character.",
    );
  }
  if (name.split("/").some((part) => part === "..")) {
    throw new Error("The path cannot go above the vault root.");
  }
}
