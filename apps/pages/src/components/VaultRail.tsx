import { foldersForKind } from "@opensesame/app-core/components/vault-rail-model.js";
import { isSpecialisedKind } from "@opensesame/app-core/lib/derived-item-kinds.js";
import type { ItemKindRow } from "@opensesame/app-core/lib/item-kinds.js";
import {
  type Folder,
  type VaultItem,
  itemTypeId,
} from "@opensesame/vault-core";
import type { PageTreeNode } from "../lib/page-to-tree.js";
import { PageTreeBranch, PageTreeLeafRow } from "./PageTreeBranch.js";

export type VaultCounts = {
  all: number;
  favorites: number;
  trash: number;
  byKind: Map<string, number>;
  byFolder: Map<string, number>;
};

const TRASH = "/vault?f=trash";

export function VaultRail({
  items,
  folders,
  counts,
  selectedTo,
  kinds,
  showHidden = false,
  allTo = "/vault",
  sharedItems,
}: {
  items: VaultItem[];
  folders: Folder[];
  counts: VaultCounts;
  selectedTo: string;
  /** One directory per item type: platform kinds, then installed types. */
  kinds: readonly ItemKindRow[];
  /** List `trash/` and empty specialised types ("show hidden items"). */
  showHidden?: boolean;
  /**
   * The "all items" entry's address. A desktop's is the vault itself; a
   * phone's bare `/vault` is the tree, so its entry asks for the list.
   */
  allTo?: string;
  /** Incoming item shares, so the rail can name the received view. */
  sharedItems?: ReadonlyMap<string, { incoming: readonly unknown[] }>;
}) {
  const live = items.filter((item) => item.deletedAt === null);
  const sharedCount = live.filter(
    (item) => (sharedItems?.get(item.id)?.incoming.length ?? 0) > 0,
  ).length;
  const showReceived =
    sharedCount > 0 ||
    selectedTo === "/vault?f=shared" ||
    selectedTo === "/vault?f=owned";
  // Empty specialised types are hidden entries, like `trash/`: listed with
  // "Show hidden items", or while one is where you are.
  const listed = kinds.filter(
    ({ id }) =>
      showHidden ||
      !isSpecialisedKind(id) ||
      (counts.byKind.get(id) ?? 0) > 0 ||
      selectedTo.split("&")[0] === `/vault?f=${id}`,
  );
  const nested = new Set(
    kinds.flatMap(({ id }) =>
      foldersForKind(id, items, folders).map((folder) => folder.id),
    ),
  );
  return (
    <div className="railtree__kids">
      <PageTreeLeafRow
        node={{
          ...vaultLeaf("all", allTo, counts.all),
          explain: VAULT_EXPLAIN.all,
        }}
        level={2}
        current={selectedTo}
      />
      <PageTreeLeafRow
        node={{
          ...vaultLeaf("favorites", "/vault?f=favorites", counts.favorites),
          explain: VAULT_EXPLAIN.favorites,
          guide: "vault.filter.favorites",
        }}
        level={2}
        current={selectedTo}
      />
      {showReceived ? (
        <>
          <PageTreeLeafRow
            node={{
              ...vaultLeaf("shared", "/vault?f=shared", sharedCount),
              explain: VAULT_EXPLAIN.shared,
            }}
            level={2}
            current={selectedTo}
          />
          <PageTreeLeafRow
            node={{
              ...vaultLeaf(
                "owned",
                "/vault?f=owned",
                live.length - sharedCount,
              ),
              explain: VAULT_EXPLAIN.owned,
            }}
            level={2}
            current={selectedTo}
          />
        </>
      ) : null}
      {listed.map(({ id, segment }) => (
        <KindFilter
          key={id}
          id={id}
          segment={segment}
          count={counts.byKind.get(id) ?? 0}
          folders={foldersForKind(id, items, folders)}
          items={items}
          selectedTo={selectedTo}
        />
      ))}
      {/* A hidden entry: listed while the rail shows hidden items, or while
          it is where you are, so the cursor always has a row to stand on. */}
      {showHidden || selectedTo === TRASH ? (
        <PageTreeLeafRow
          node={{
            ...vaultLeaf("trash", TRASH, counts.trash, true),
            hidden: true,
            kind: "trash",
            explain: VAULT_EXPLAIN.trash,
          }}
          level={2}
          current={selectedTo}
        />
      ) : null}
      {folders
        .filter((folder) => !nested.has(folder.id))
        .map((folder) => (
          <PageTreeLeafRow
            key={folder.id}
            node={{
              ...vaultLeaf(
                folder.name,
                `/vault?folder=${encodeURIComponent(folder.id)}`,
                counts.byFolder.get(folder.id) ?? 0,
                true,
                folder.id,
              ),
              explain: VAULT_EXPLAIN.folder,
            }}
            level={2}
            current={selectedTo}
          />
        ))}
    </div>
  );
}

/** What each vault rail entry is, for `K` and `Explain` (ADR 0229). */
const VAULT_EXPLAIN = {
  all: "Every item in this vault, except the trash.",
  favorites: "Items you starred. Press . on an item to star or unstar it.",
  shared: "Items someone else shared with you.",
  owned:
    "Items that belong to this vault, not shared with you by someone else.",
  trash: "Items you deleted. Restore them, or empty the trash for good.",
  folder: "A folder you made in this vault.",
} as const;

function kindExplain(segment: string): string {
  return `Every ${segment.replace(/\/$/, "")} item in this vault.`;
}

function vaultLeaf(
  label: string,
  href: string,
  count: number,
  dir = false,
  id = label,
): PageTreeNode {
  return { id, label, href, children: [], branch: false, count, dir };
}

function KindFilter({
  id,
  segment,
  count,
  folders,
  items,
  selectedTo,
}: {
  id: string;
  segment: string;
  count: number;
  folders: Folder[];
  items: VaultItem[];
  selectedTo: string;
}) {
  if (folders.length === 0) {
    return (
      <PageTreeLeafRow
        node={{
          ...vaultLeaf(segment, `/vault?f=${id}`, count, false, id),
          explain: kindExplain(segment),
          guide: id === "account" ? "vault.filter.logins" : undefined,
        }}
        level={2}
        current={selectedTo}
      />
    );
  }
  return (
    <PageTreeBranch
      node={{
        id,
        label: segment,
        href: `/vault?f=${id}`,
        explain: kindExplain(segment),
        branch: true,
        count,
        children: folders.map((folder) => ({
          id: folder.id,
          label: folder.name,
          href: `/vault?f=${id}&folder=${encodeURIComponent(folder.id)}`,
          children: [],
          branch: false,
          dir: true,
          explain: VAULT_EXPLAIN.folder,
          count: items.filter(
            (item) =>
              item.deletedAt === null &&
              itemTypeId(item) === id &&
              item.folderId === folder.id,
          ).length,
        })),
      }}
      level={2}
      current={selectedTo}
    />
  );
}
