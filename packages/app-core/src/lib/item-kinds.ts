/**
 * Which item kinds a person may *create* here (SURFACE-08).
 *
 * The minimal vault owns the base secret. Every other built-in kind —
 * accounts, cards, notes, passkeys, certificates, and the typed
 * projections onto that secret — is an `item-kind` contribution from the
 * capability that owns it, so its creation surfaces (the rail filter, the
 * type picker, the filtered "+ new") exist only while that capability is in
 * the plan (ADR 0153). Existing records of an excluded kind still render:
 * the parsers are untouched and the unknown-type fallback is the same one a
 * community type uses.
 */

import type { Folder, VaultItem } from "@opensesame/vault-core";
import {
  KIND_LABEL,
  itemTypeRegistry,
  typeLabel,
} from "@opensesame/vault-core";
import type { FieldValue, FieldValues } from "@opensesame/vault-item-types";
import {
  BUILTIN_TYPE_IDS,
  RESERVED_DIRECTORIES,
  RESERVED_TYPE_IDS,
  directoryName,
} from "@opensesame/vault-item-types";
import type { ComponentType } from "react";
import { contributionsSnapshot } from "./contributions.js";
import { derivedKindOrder, derivedKindSegment } from "./derived-item-kinds.js";
import { getPackSnapshot, isPackOn } from "./type-packs/state.js";

/** The form that creates an item of a contributed kind (a drop's ceremony). */
export type ItemCreateProps = Readonly<{
  initialName?: string;
  initialFolder?: Folder;
  onTypeChange?: (typeId: string, name: string, folder: Folder | null) => void;
}>;

/** A typed item's values, as its kind's own editor and view receive them. */
export type TypedKindProps = Readonly<{
  itemName: string;
  values: FieldValues;
}>;

/**
 * What a kind draws in place of the fields its definition lists, and the
 * check its draft passes before it is sealed. A stored item still opens in
 * the generic fields when the capability is off.
 */
export type TypedKindContribution = Readonly<{
  Fields: ComponentType<
    TypedKindProps &
      Readonly<{ onChange: (fieldId: string, value: FieldValue) => void }>
  >;
  View: ComponentType<TypedKindProps>;
  /** Why this draft cannot be saved, or null when it can. */
  problem: (itemName: string, values: FieldValues) => string | null;
}>;

export type ItemKindContribution = Readonly<{
  kind: string;
  label: string;
  segment: string;
  Icon?: ComponentType;
  order: number;
  /**
   * Stored records of this kind still render when this is false, and no
   * creation surface offers the kind.
   */
  creatable?: boolean;
  /** The record view for a stored item of this kind. */
  Record?: ComponentType<{ item: VaultItem }>;
  /** Creating one opens this form in place of the item editor. */
  Create?: ComponentType<ItemCreateProps>;
  /** The kind's own fields, for a type the generic ones do not serve. */
  typed?: TypedKindContribution;
}>;

export type ItemKindRow = Readonly<{
  /** The item type id, also the `?f=` filter value. */
  id: string;
  /** The rail's directory name under `vault/`. */
  segment: string;
  label: string;
  order: number;
}>;

/**
 * The kinds the minimal vault ships: the base secret, and the file that
 * projects onto it. Contributed kinds fill the other orders (accounts 0,
 * passkeys 20, cards 30, notes 60, certificates 70).
 */
export const CORE_ITEM_KINDS: readonly ItemKindRow[] = [
  { id: "secret", segment: "secrets", label: "Secret", order: 40 },
  { id: "file", segment: "files", label: "File", order: 45 },
];

/**
 * The built-in kinds a person switched on in Settings › Item types
 * (ADR 0165). They take the rail position the same kind has when a
 * capability contributes it, so a type reads the same wherever it came from.
 */
export function packItemKinds(): readonly ItemKindRow[] {
  const snapshot = getPackSnapshot();
  const registry = itemTypeRegistry();
  return Object.keys(snapshot.status)
    .filter((id) => isPackOn(id, snapshot))
    .sort()
    .flatMap((id, index) => {
      const definition = registry.get(id);
      if (definition === undefined) return [];
      return [
        {
          id,
          segment: derivedKindSegment(id, directoryName(definition)),
          label: definition.spec.title,
          order: derivedKindOrder(id, index),
        },
      ];
    });
}

export function itemKindsFrom(
  contributions: readonly ItemKindContribution[],
  packs: readonly ItemKindRow[] = packItemKinds(),
): readonly ItemKindRow[] {
  const contributed = contributions
    .filter((entry) => entry.creatable !== false)
    .filter((entry) => !CORE_ITEM_KINDS.some((core) => core.id === entry.kind))
    .map((entry) => ({
      id: entry.kind,
      segment: entry.segment,
      label: entry.label,
      order: entry.order,
    }));
  const seen = new Set([
    ...CORE_ITEM_KINDS.map((row) => row.id),
    ...contributed.map((row) => row.id),
  ]);
  const chosen = packs.filter((row) => !seen.has(row.id));
  return [...CORE_ITEM_KINDS, ...contributed, ...chosen].sort((left, right) =>
    left.order !== right.order
      ? left.order - right.order
      : left.id.localeCompare(right.id),
  );
}

/**
 * Built-in kinds a capability owns. A community type (ADR 0087) is not among
 * them: it is the core vault's own plugin mechanism and stays creatable.
 * Every built-in id is gated, including the typed projections onto secret,
 * so a minimal plan offers the secret and the file.
 */
const GATED_KINDS: ReadonlySet<string> = new Set([
  ...Object.keys(KIND_LABEL).filter((kind) => kind !== "typed"),
  ...BUILTIN_TYPE_IDS,
]);

/** Type directories sort after every platform kind (certs is 70). */
const TYPE_DIRECTORY_ORDER = 100;

/**
 * One vault directory per item type (ADR 0087). After the platform kinds
 * come every installed type — installing one is what makes its directory, so
 * it shows before it holds an item — and then any other type the vault holds
 * items of (a built-in with no platform kind, a type installed on another
 * device and not here), so no item is left without a directory. A kind a
 * capability owns never comes back this way: without the capability it has
 * no directory, only the records (SURFACE-08).
 *
 * The registry refuses an install whose directory is taken, so a registered
 * type always gets its own name; only a type not installed here, named by its
 * bare id, can meet a taken one, and it is numbered rather than merged. An id
 * that is also a filter (`trash`) gets no directory at all: its link would
 * open the filter. Its items stay under `all`.
 */
export function withTypeDirectories(
  rows: readonly ItemKindRow[],
  present: Iterable<string> = [],
): readonly ItemKindRow[] {
  const registry = itemTypeRegistry();
  const ids = new Set(rows.map((row) => row.id));
  const taken = new Set([
    ...RESERVED_DIRECTORIES,
    ...rows.map((row) => row.segment),
  ]);
  const wanted = new Set(
    registry
      .list()
      .filter(({ source }) => source !== "builtin")
      .map(({ definition }) => definition.metadata.id),
  );
  for (const id of present) {
    if (GATED_KINDS.has(id) || id === "typed") continue;
    if (!RESERVED_TYPE_IDS.includes(id)) wanted.add(id);
  }
  const added = [...wanted]
    .filter((id) => !ids.has(id))
    .map((id) => {
      const definition = registry.get(id);
      return {
        id,
        name: definition === undefined ? id : directoryName(definition),
      };
    })
    .sort((left, right) => left.name.localeCompare(right.name));
  const directories: ItemKindRow[] = [];
  for (const { id, name } of added) {
    let segment = name;
    for (let n = 2; taken.has(segment); n += 1) segment = `${name}-${n}`;
    taken.add(segment);
    directories.push({
      id,
      segment,
      label: typeLabel(id),
      order: TYPE_DIRECTORY_ORDER + directories.length,
    });
  }
  return [...rows, ...directories];
}

/**
 * Core kinds, the approved `item-kind` contributions and every installed
 * type, sorted. The rail adds the types its items hold on top of this.
 */
export function itemKindsSnapshot(): readonly ItemKindRow[] {
  return withTypeDirectories(itemKindsFrom(contributionsSnapshot("item-kind")));
}

/** Whether a creation surface may offer `kind` on this installation. */
export function isCreatableItemKind(kind: string): boolean {
  if (!GATED_KINDS.has(kind)) return true;
  return itemKindsSnapshot().some((row) => row.id === kind);
}

/**
 * The kind a creation surface opens on when nothing named one.
 *
 * The first kind this installation may create, in the rail's own order — so a
 * device without the account capability opens on the first type it does have,
 * rather than on a type it cannot create and a name generated for it. Falls
 * back to `secret` only if the registry somehow offers nothing at all.
 */
export function defaultCreatableKind(): string {
  return itemKindsSnapshot()[0]?.id ?? "secret";
}
