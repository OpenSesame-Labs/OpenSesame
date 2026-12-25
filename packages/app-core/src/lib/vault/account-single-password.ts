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
 * An account keeps one live password whose plaintext history can record.
 * Extra methods that produce a plaintext password are removed and returned
 * so that history can record them. A sealed password, a Sphinx password, a
 * pepper slot, or any other method with no plaintext stays on the account:
 * deleting it would drop a secret history cannot keep.
 */
export function collapseAccountPasswordMethods(
  account: AccountItem,
): CollapsedAccountPasswords {
  const passwords = methodsOfType(account, "password");
  if (passwords.length <= 1) return { account, retired: [] };
  const keep = primaryPasswordMethod(account);
  if (!keep) return { account, retired: [] };
  const retired: RetiredAccountPassword[] = [];
  const drop = new Set<string>();
  for (const method of passwords) {
    if (method.id === keep.id) continue;
    const password = plaintextPassword(method);
    if (password === "") continue;
    retired.push({ methodId: method.id, password });
    drop.add(method.id);
  }
  if (drop.size === 0) return { account, retired: [] };
  return {
    account: {
      ...account,
      methods: account.methods.filter(
        (method) => method.type !== "password" || !drop.has(method.id),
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
