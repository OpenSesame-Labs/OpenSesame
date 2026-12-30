/** Vault item fixtures with fresh mutable fields for each test. */
import { itemManifest } from "@opensesame/app-core/lib/item-kinds.test-support.js";
import {
  type DropItem,
  type NoteItem,
  type SecretItem,
  type VaultItem,
  createTypedItem,
  itemTypeRegistry,
  newValues,
} from "@opensesame/vault-core";

import { vi } from "vitest";
import type { VaultTreeActions } from "./vault-menu.js";

export { makeAccount } from "./account.test-support.js";

function itemDefaults(notes = "") {
  return {
    folderId: null,
    favorite: false,
    notes,
    fields: [],
    createdAt: "2026-08-01T00:00:00Z",
    updatedAt: "2026-08-01T00:00:00Z",
    deletedAt: null,
  };
}

export function makeNote(overrides: Partial<NoteItem> = {}): NoteItem {
  return {
    id: "itm_2",
    kind: "note",
    name: "Scratch pad",
    ...itemDefaults("remember the milk"),
    ...overrides,
  };
}

export function makeSecret(overrides: Partial<SecretItem> = {}): SecretItem {
  return {
    id: "itm_secret",
    kind: "secret",
    name: "Deploy token",
    ...itemDefaults(),
    value: "sk_live_not_a_real_token",
    ceiling: [],
    grantees: [],
    connectionRef: "",
    ...overrides,
  };
}

export function makeDrop(overrides: Partial<DropItem> = {}): DropItem {
  return {
    id: "itm_drop",
    kind: "drop",
    name: "amber-falcon-breeze",
    ...itemDefaults(),
    state: "pending",
    claimId: "clm_1",
    bearerToken: "osc_clm_clm_1.secret",
    expiresAt: "2027-01-15T10:30:00.000Z",
    ...overrides,
  };
}

export const BANK_LOCKER = itemManifest({
  id: "safe-deposit",
  title: "Safe deposit box",
  plural: "Safe deposit boxes",
  extension: ".box",
  summary: "A box number, the branch that holds it, and the key code.",
  categories: ["finance"],
  section: "box",
  fields: [
    { id: "branch", type: "string", label: "Branch", required: true },
    { id: "boxNumber", type: "string", label: "Box number" },
    { id: "keyCode", type: "concealed", label: "Key code" },
    { id: "aliases", type: "string", label: "Alias", multiple: true },
    { id: "host", type: "host-port", label: "Endpoint" },
  ],
  native: {
    secret: "keyCode",
    trailer: [
      { key: "branch", field: "branch" },
      { key: "box_number", field: "boxNumber" },
    ],
  },
  subtitle: ["branch", "boxNumber"],
  search: ["branch"],
});

export function makeBoxItem(name = "Deposit box"): VaultItem {
  const definition = itemTypeRegistry().get("safe-deposit");
  if (definition === undefined)
    throw new Error("safe-deposit is not installed");
  return {
    ...createTypedItem(
      definition,
      {
        ...newValues(definition),
        branch: "High Street",
        boxNumber: "114",
        keyCode: "8891",
      },
      name,
    ),
    id: "itm_box",
  };
}

export function vaultTreeActions(): VaultTreeActions {
  return {
    open: vi.fn(),
    preview: vi.fn(),
    copySecret: vi.fn(),
    copyCredential: vi.fn(),
    copyUsername: vi.fn(),
    edit: vi.fn(),
    trash: vi.fn(),
    favorite: vi.fn(),
    share: vi.fn(),
    shareGrant: vi.fn(),
    create: vi.fn(),
  };
}
