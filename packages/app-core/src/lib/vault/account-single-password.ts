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

function plaintextPassword(method: PasswordMethod): string {
  return completePassword(producePassword(method)) ?? "";
}

/**
 * The one password method this account should keep live.
 * The canonical `${id}:password` slot wins. Otherwise keep the first method
 * that still has plaintext, so a sealed, Sphinx, pepper, or blank row earlier
 * in the list does not hide the password history can record.
 */
export function primaryPasswordMethod(
  account: AccountItem,
): PasswordMethod | undefined {
  const passwords = methodsOfType(account, "password");
  if (passwords.length === 0) return undefined;
  const canonical = passwords.find(
    (method) => method.id === `${account.id}:password`,
  );
  if (canonical) return canonical;
  return (
    passwords.find((method) => plaintextPassword(method) !== "") ?? passwords[0]
  );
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

/**
 * Replace the readable password, never append a second one.
 * Sealed, Sphinx, pepper, and blank methods stay on the account: collapse
 * keeps them because history cannot store their secret.
 */
export function replaceAccountPasswordMethod(
  account: AccountItem,
  next: PasswordMethod,
): AccountItem {
  const kept = account.methods.filter((method) => {
    if (method.type !== "password") return true;
    if (method.id === next.id) return false;
    return plaintextPassword(method) === "";
  });
  return { ...account, methods: [...kept, next] };
}
