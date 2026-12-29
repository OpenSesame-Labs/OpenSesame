/**
 * The vault records `VaultSection`'s suites build on — one account, one note, one
 * secret, one drop — each with every field the model requires and an override
 * hook for the one a test cares about. Test support: never imported by the
 * app. Lifted out of `VaultSection.test.tsx` to keep that file inside the
 * module-size budget (ADR 0093).
 */

import {
  type DropItem,
  type NoteItem,
  type SecretItem,
  type VaultItem,
  createTypedItem,
  itemTypeRegistry,
  newValues,
} from "@opensesame/vault-core";

export { makeAccount } from "./account.test-support.js";

export function makeNote(overrides: Partial<NoteItem> = {}): NoteItem {
  return {
    id: "itm_2",
    kind: "note",
    name: "Scratch pad",
    folderId: null,
    favorite: false,
    notes: "remember the milk",
    fields: [],
    createdAt: "2026-08-01T00:00:00Z",
    updatedAt: "2026-08-01T00:00:00Z",
    deletedAt: null,
    ...overrides,
  };
}

export function makeSecret(overrides: Partial<SecretItem> = {}): SecretItem {
  return {
    id: "itm_secret",
    kind: "secret",
    name: "Deploy token",
    folderId: null,
    favorite: false,
    notes: "",
    fields: [],
    createdAt: "2026-08-01T00:00:00Z",
    updatedAt: "2026-08-01T00:00:00Z",
    deletedAt: null,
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
    folderId: null,
    favorite: false,
    notes: "",
    fields: [],
    createdAt: "2026-08-01T00:00:00Z",
    updatedAt: "2026-08-01T00:00:00Z",
    deletedAt: null,
    state: "pending",
    claimId: "clm_1",
    bearerToken: "osc_clm_clm_1.secret",
    expiresAt: "2027-01-15T10:30:00.000Z",
    ...overrides,
  };
}

export const BANK_LOCKER = JSON.stringify({
  apiVersion: "opensesame.dev/v1alpha1",
  kind: "VaultItemType",
  metadata: {
    id: "safe-deposit",
    version: "1.0.0",
    publisher: "https://community.test",
  },
  spec: {
    title: "Safe deposit box",
    plural: "Safe deposit boxes",
    extension: ".box",
    summary: "A box number, the branch that holds it, and the key code.",
    categories: ["finance"],
    sections: [
      {
        id: "box",
        title: "Box",
        fields: [
          { id: "branch", type: "string", label: "Branch", required: true },
          { id: "boxNumber", type: "string", label: "Box number" },
          { id: "keyCode", type: "concealed", label: "Key code" },
          { id: "aliases", type: "string", label: "Alias", multiple: true },
          { id: "host", type: "host-port", label: "Endpoint" },
        ],
      },
    ],
    native: {
      secret: "keyCode",
      trailer: [
        { key: "branch", field: "branch" },
        { key: "box_number", field: "boxNumber" },
      ],
    },
    cxf: { credential: "custom-fields" },
    subtitle: ["branch", "boxNumber"],
    search: ["branch"],
  },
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
