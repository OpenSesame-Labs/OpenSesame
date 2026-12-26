import {
  type AccountItem,
  type PasswordMethod,
  completePassword,
  methodsOfType,
  producePassword,
} from "@opensesame/vault-core";

export type RetiredAccountPassword = {
  methodId: string;
  password: string;
};

export type CollapsedAccountPasswords = {
  account: AccountItem;
  retired: RetiredAccountPassword[];
};

/** The one password method this account should keep live. */
export function primaryPasswordMethod(
  account: AccountItem,
): PasswordMethod | undefined {
  const passwords = methodsOfType(account, "password");
  if (passwords.length === 0) return undefined;
  const canonical = passwords.find(
    (method) => method.id === `${account.id}:password`,
  );
  return canonical ?? passwords[0];
}

function plaintextPassword(method: PasswordMethod): string {
  return completePassword(producePassword(method)) ?? "";
}

/**
 * An account holds at most one live password. Extra password methods are
 * removed from the body; their plaintext values are returned so history can
 * record them without loss.
 */
export function collapseAccountPasswordMethods(
  account: AccountItem,
): CollapsedAccountPasswords {
  const passwords = methodsOfType(account, "password");
  if (passwords.length <= 1) return { account, retired: [] };
  const keep = primaryPasswordMethod(account);
  if (!keep) return { account, retired: [] };
  const retired = passwords
    .filter((method) => method.id !== keep.id)
    .map((method) => ({
      methodId: method.id,
      password: plaintextPassword(method),
    }))
    .filter((entry) => entry.password !== "");
  return {
    account: {
      ...account,
      methods: account.methods.filter(
        (method) => method.type !== "password" || method.id === keep.id,
      ),
    },
    retired,
  };
}

/** Replace the live password method, never append a second one. */
export function replaceAccountPasswordMethod(
  account: AccountItem,
  next: PasswordMethod,
): AccountItem {
  const without = account.methods.filter(
    (method) => method.type !== "password",
  );
  return { ...account, methods: [...without, next] };
}
