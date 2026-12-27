import {
  concealedValue,
  username,
} from "@opensesame/app-core/sections/vault-section-model.js";
import {
  type AccountItem,
  type VaultItem,
  credentialLine,
  handoff,
  produceAccountPassword,
} from "@opensesame/vault-core";

import type { CopyResult } from "../../lib/vault/hooks.js";
import { credentialChoices } from "./account-credentials.js";

/**
 * Whether the list's "copy secret" has something to give: an account's
 * password counts when the facade produces one, whole or up to its pepper's slot;
 * one with no password gives its API key or token as a header line.
 */
export function canCopySecret(item: VaultItem): boolean {
  if (item.kind !== "account") return Boolean(concealedValue(item));
  return accountSecretToCopy(item) !== null;
}

/**
 * What an account's copy puts out (ADR 0174): the password, or what comes before
 * a pepper's slot; with no password, its API key or token as the header line a
 * request takes. `null` is nothing to copy. The pepper is never asked for.
 */
export function accountSecretToCopy(item: AccountItem): string | null {
  return accountCopy(item).value;
}

function accountCopy(item: AccountItem) {
  const produced = produceAccountPassword(item);
  return {
    value: handoff(produced)?.now ?? credentialLine(item),
    wholePassword: produced.status === "ok",
  };
}

export function vaultCopyActions(
  copy: (value: string) => Promise<CopyResult>,
  onPassword: () => void,
) {
  async function write(
    value: string | null | undefined,
    wholePassword = false,
  ) {
    if (value && (await copy(value)) === "copied" && wholePassword)
      onPassword();
  }
  return {
    copySecret(item: VaultItem) {
      if (item.kind === "account") {
        const { value, wholePassword } = accountCopy(item);
        return write(value, wholePassword);
      }
      // The y key also copies a password kept as a standalone credential.
      // Its saved part alone is still copyable when a pepper goes last.
      const whole =
        item.kind === "credential" &&
        item.method.type === "password" &&
        !item.method.pepper;
      return write(concealedValue(item), whole);
    },
    async copyCredential(item: VaultItem, choiceId: string) {
      const holder =
        item.kind === "account"
          ? item
          : item.kind === "credential"
            ? { methods: [item.method] }
            : null;
      if (!holder) return;
      const choice = credentialChoices(holder).find(
        (candidate) => candidate.id === choiceId,
      );
      if (choice) await write(await choice.read(), choice.wholePassword);
    },
    copyUsername(item: VaultItem) {
      void write(username(item));
    },
  };
}
