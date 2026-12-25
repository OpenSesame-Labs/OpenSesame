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
 * Sealed and Sphinx passwords, and a pepper slot that still has a password
 * around it, are secret on purpose. An empty field with pepper merely on is
 * blank: history can record nothing from it.
 */
function intentionalNonPlaintext(method: PasswordMethod): boolean {
  const produced = producePassword(method);
  return produced.status === "legacy" || produced.status === "slotted";
}

/**
 * The one password method this account should keep live.
 * A canonical `${id}:password` slot wins when it has plaintext, or when it is
 * sealed, Sphinx, or pepper and therefore has no plaintext on purpose.
 * A blank canonical slot must not hide another method that still has
 * plaintext: collapse would retire that password, and a replace aimed at the
 * empty slot would drop it without a history record. Otherwise keep the first
 * plaintext, then the first method.
 */
export function primaryPasswordMethod(
  account: AccountItem,
): PasswordMethod | undefined {
  const passwords = methodsOfType(account, "password");
  if (passwords.length === 0) return undefined;
  const canonical = passwords.find(
    (method) => method.id === `${account.id}:password`,
  );
  if (
    canonical &&
    (plaintextPassword(canonical) !== "" || intentionalNonPlaintext(canonical))
  ) {
    return canonical;
  }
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
