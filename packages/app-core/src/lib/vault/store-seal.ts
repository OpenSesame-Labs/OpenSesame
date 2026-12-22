/**
 * Sealing the body to its tomb, and noting in the header how far it has got.
 *
 * Split out of `store.ts`: the store decides when a body is written; this file
 * seals it, stores it, and keeps the header's rollback witness behind it.
 */

import { isJsonObject, isString } from "@opensesame/os-domain";
import {
  type VaultBody,
  type VaultHeader,
  type VaultItem,
  assertSealed,
  itemTypeId,
  normalizeVaultBody,
  sealJson,
  vaultSealBinding,
} from "@opensesame/vault-core";
import {
  BODY_PATH,
  HEADER_PATH,
  writePlaintextFile,
  writeSealedFile,
} from "../vfs.js";

import type { TombWriteTurn } from "../vfs-write-order.js";

/** A body written to its tomb: its revision, its seal, and the header to hold after. */
export type WrittenBody = Readonly<{
  rev: number;
  mark: string;
  header: VaultHeader | null;
}>;

/**
 * Seal `body` as the next revision, store it, and then note the revision in
 * the header. The revision advances only after the sealed write lands, so the
 * caller records it on its body then.
 */
export async function writeBody(
  tomb: string,
  vaultKey: CryptoKey,
  body: VaultBody,
  header: VaultHeader | null,
  check: () => void = () => {},
  turn?: TombWriteTurn,
): Promise<WrittenBody> {
  check();
  const rev = (body.rev ?? 0) + 1;
  const sealed = await sealJson(
    vaultKey,
    // The one door every write goes through: a `login` that reached memory by
    // any route is sealed as the account it is (ADR 0172), never as a login.
    normalizeVaultBody({ ...body, rev }),
    vaultSealBinding(tomb, BODY_PATH),
  );
  check();
  assertSealed(sealed);
  await writeSealedFile(tomb, BODY_PATH, sealed, check, turn);
  check();
  return {
    rev,
    mark: sealed.ivB64,
    header: await noteBodyRev(tomb, header, rev, check, turn !== undefined),
  };
}

/**
 * Note in the header how far the body has got, and return the header to hold.
 * Written after the body, never before: trailing by one is harmless — the body
 * is simply newer — while leading by one would accuse an intact vault of
 * having been rolled back.
 */
async function noteBodyRev(
  tomb: string,
  header: VaultHeader | null,
  rev: number,
  check: () => void,
  deferPublication: boolean,
): Promise<VaultHeader | null> {
  check();
  if (!header || (header.bodyRev ?? 0) >= rev) return header;
  const next: VaultHeader = { ...header, bodyRev: rev };
  // The root turn publishes its complete HEADER after the new BODY/wrap.
  // Keep intermediate revision witnesses in memory until that publication.
  if (deferPublication) return next;
  try {
    await writePlaintextFile(tomb, HEADER_PATH, JSON.stringify(next), check);
    check();
  } catch {
    check();
    // The body is safely stored; only the rollback witness is behind. Losing
    // it costs detection, not data, and the next write will catch it up.
    return header;
  }
  return next;
}

/**
 * `exportSealed`'s file holding only the items named in `ids`, with the
 * credentials of any account among them, the folders they sit in and the item
 * types they need, sealed afresh under the same vault key and bound to the
 * same tomb. So the vault's own unlock opens it, and the vault's Import merges
 * it like any backup. Nothing else of the body (its device key, wraps,
 * tombstones, environments) is carried.
 */
export async function sealedItemsExport(
  wholeExport: string,
  vaultKey: CryptoKey | null,
  body: VaultBody,
  ids: ReadonlySet<string>,
): Promise<string> {
  if (!vaultKey) throw new Error("The vault is locked.");
  const file = JSON.parse(wholeExport);
  if (!isJsonObject(file) || !isString(file.tomb)) {
    throw new Error("There is no vault to export.");
  }
  const items = body.items.filter(
    (item) => ids.has(item.id) || ownedBy(item, ids),
  );
  if (items.length === 0) throw new Error("There is nothing to export.");
  const sealed = await sealJson(
    vaultKey,
    normalizeVaultBody({
      v: 1,
      items,
      folders: body.folders.filter((folder) =>
        items.some((item) => item.folderId === folder.id),
      ),
      ...neededTypes(body, items),
    }),
    vaultSealBinding(file.tomb, BODY_PATH),
  );
  assertSealed(sealed);
  const exportedAt = new Date().toISOString();
  return JSON.stringify({ ...file, exportedAt, body: sealed }, null, 2);
}

function ownedBy(item: VaultItem, accounts: ReadonlySet<string>): boolean {
  return (
    item.kind === "credential" &&
    item.accountId !== null &&
    accounts.has(item.accountId)
  );
}

function neededTypes(
  body: VaultBody,
  items: readonly VaultItem[],
): Pick<VaultBody, "itemTypes"> {
  const installed = body.itemTypes;
  if (!installed) return {};
  const used = new Set(items.map(itemTypeId));
  return {
    itemTypes: Object.fromEntries(
      Object.entries(installed).filter(([id]) => used.has(id)),
    ),
  };
}
