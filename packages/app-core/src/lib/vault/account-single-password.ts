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

/**
 * The password history can store, or null when the method cannot be read
 * (pepper slot, legacy generator, or an absent secret). Null is not `""`:
 * an empty string is a readable value with nothing to archive.
 */
export function readableAccountPassword(method: PasswordMethod): string | null {
  return completePassword(producePassword(method));
}

/**
 * A password worth keeping as the live one. Null and `""` are not: an empty
 * canonical method must not retire every other readable secret.
 */
function livePassword(method: PasswordMethod): string | null {
  const password = readableAccountPassword(method);
  if (password === null || password === "") return null;
  return password;
}

/** The one password method this account should keep live. */
export function primaryPasswordMethod(
  account: AccountItem,
): PasswordMethod | undefined {
  const passwords = methodsOfType(account, "password");
  if (passwords.length === 0) return undefined;
  const canonical = passwords.find(
    (method) => method.id === `${account.id}:password`,
  );
  // A peppered, sealed, or empty canonical method is not the live password.
  // Prefer it only when it can be read; otherwise keep the usable secret.
  if (canonical && livePassword(canonical) !== null) return canonical;
  const readable = passwords.find((method) => livePassword(method) !== null);
  return readable ?? canonical ?? passwords[0];
}

/**
 * An account holds at most one readable password. Extra readable passwords
 * are removed and returned so history can record them. A method whose
 * password cannot be read stays on the account: dropping it would lose it
 * with no history entry.
 */
export function collapseAccountPasswordMethods(account: AccountItem): {
  account: AccountItem;
  retired: RetiredAccountPassword[];
} {
  const passwords = methodsOfType(account, "password");
  if (passwords.length <= 1) return { account, retired: [] };
  const keep = primaryPasswordMethod(account);
  if (!keep) return { account, retired: [] };
  const keepIds = new Set<string>([keep.id]);
  const retired: RetiredAccountPassword[] = [];
  for (const method of passwords) {
    if (method.id === keep.id) continue;
    const password = readableAccountPassword(method);
    if (password === null) {
      keepIds.add(method.id);
      continue;
    }
    if (password === "") continue;
    retired.push({ methodId: method.id, password });
  }
  return {
    account: {
      ...account,
      methods: account.methods.filter(
        (method) => method.type !== "password" || keepIds.has(method.id),
      ),
    },
    retired,
  };
}

/**
 * Collapse `next`, then reconcile password methods that `existing` still
 * holds and the collapsed account does not: unreadable methods go back on
 * the account, readable ones are retired, and an empty string is dropped.
 */
export function retainAccountPasswords(
  next: AccountItem,
  existing: AccountItem | undefined,
): { account: AccountItem; retired: RetiredAccountPassword[] } {
  const collapsed = collapseAccountPasswordMethods(next);
  if (existing === undefined) return collapsed;
  const keptIds = new Set(
    methodsOfType(collapsed.account, "password").map((method) => method.id),
  );
  const retiredIds = new Set(collapsed.retired.map((entry) => entry.methodId));
  const restored: PasswordMethod[] = [];
  const retired = [...collapsed.retired];
  for (const method of methodsOfType(existing, "password")) {
    if (keptIds.has(method.id)) {
      const previous = readableAccountPassword(method);
      const current = methodsOfType(collapsed.account, "password").find(
        (entry) => entry.id === method.id,
      );
      const now = current ? readableAccountPassword(current) : null;
      if (
        previous !== null &&
        previous !== "" &&
        previous !== now &&
        !retiredIds.has(method.id)
      ) {
        retired.push({ methodId: method.id, password: previous });
        retiredIds.add(method.id);
      }
      continue;
    }
    if (retiredIds.has(method.id)) {
      // Collapse already retired this id from the draft. A different secret
      // still on the vault copy has to be archived too, or a multi-password
      // save drops it.
      const password = readableAccountPassword(method);
      const drafted = retired.find((entry) => entry.methodId === method.id);
      if (
        password !== null &&
        password !== "" &&
        password !== drafted?.password
      ) {
        retired.push({ methodId: method.id, password });
      }
      continue;
    }
    const password = readableAccountPassword(method);
    if (password === null) {
      restored.push(method);
      keptIds.add(method.id);
      continue;
    }
    if (password === "") continue;
    retired.push({ methodId: method.id, password });
    retiredIds.add(method.id);
  }
  if (restored.length === 0) return { account: collapsed.account, retired };
  return {
    account: {
      ...collapsed.account,
      methods: [...collapsed.account.methods, ...restored],
    },
    retired,
  };
}

/**
 * Retired passwords for one save. A retirement is dropped only when that
 * method is still on the account and its readable secret is still this
 * password. An in-place rotation keeps the previous secret.
 */
export function mergeRetiredPasswords(
  account: AccountItem,
  ...groups: readonly (readonly RetiredAccountPassword[] | undefined)[]
): RetiredAccountPassword[] {
  const live = new Map<string, string | null>();
  for (const method of methodsOfType(account, "password")) {
    live.set(method.id, readableAccountPassword(method));
  }
  const merged: RetiredAccountPassword[] = [];
  const seen = new Set<string>();
  for (const group of groups) {
    for (const entry of group ?? []) {
      if (entry.password === "") continue;
      const current = live.get(entry.methodId);
      if (current !== undefined && current === entry.password) continue;
      const key = `${entry.methodId}\0${entry.password}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(entry);
    }
  }
  return merged;
}

/**
 * Replace the live password method, never append a second readable one.
 * Pepper, sealed, and legacy methods stay: history can only store a digest,
 * so dropping an unreadable method would lose it.
 */
export function replaceAccountPasswordMethod(
  account: AccountItem,
  next: PasswordMethod,
): AccountItem {
  const kept = account.methods.filter((method) => {
    if (method.type !== "password") return true;
    if (method.id === next.id) return false;
    return readableAccountPassword(method) === null;
  });
  return { ...account, methods: [...kept, next] };
}
