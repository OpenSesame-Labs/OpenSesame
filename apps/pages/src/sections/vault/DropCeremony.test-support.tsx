import { clearNotices } from "@opensesame/app-core/lib/notices.js";
import { dropSeams } from "@opensesame/app-core/lib/vault/drop.js";
import { registerTutorialRealm } from "@opensesame/app-core/tutorial/registry/optional-tutorials.test-support.js";
import type { DropItem, SecretItem, VaultItem } from "@opensesame/vault-core";
import { cleanup, screen } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter } from "react-router";
import { afterAll, afterEach, beforeAll, beforeEach, vi } from "vitest";

import { vaultHooksSeams } from "../../lib/vault/hooks.js";
import { ShareSecretDrop } from "./DropCeremony.js";
import {
  makeDrop as sectionDrop,
  makeSecret as sectionSecret,
} from "./section-items.test-support.js";

export const store = {
  saveItem: vi.fn<(item: VaultItem) => Promise<void>>(),
  purgeItem: vi.fn<(id: string) => Promise<void>>(),
  toggleFavorite: vi.fn<(id: string) => Promise<void>>(),
  trashItem: vi.fn<(id: string) => Promise<void>>(),
  restoreItem: vi.fn<(id: string) => Promise<void>>(),
};
export const createClaim = vi.fn();
export const pollClaim = vi.fn();

function lockedVault() {
  const items: VaultItem[] = [];
  const folders: [] = [];
  return {
    items,
    folders,
    status: "locked",
    prefs: {
      autoLockMinutes: 0,
      lockOnHide: false,
      signOutOnLock: false,
      clipboardClearSeconds: 30,
      theme: "system" as const,
    },
  };
}

export const vault = { current: lockedVault() };

export function sessionFor(claimId = "clm_test") {
  return {
    claimId,
    bearerToken: `osc_clm_${claimId}.secret`,
    userCode: "ABCD-EFGH",
    verifyUrl: "https://pages.example/OpenSesame/claim",
    expiresAt: "2026-08-30T10:00:00.000Z",
  };
}

export function portableSessionFor(claimId = "pdrop_test") {
  return {
    ...sessionFor(claimId),
    bearerToken: `osc_pdrop_${"A".repeat(22)}.${"B".repeat(43)}`,
    pkt: "ospd2.packet",
  };
}

export function makeSecret(overrides: Partial<SecretItem> = {}): SecretItem {
  return sectionSecret({ value: "s3cr3t-value", ...overrides });
}

export function makeDrop(overrides: Partial<DropItem> = {}): DropItem {
  const { claimId, bearerToken } = sessionFor();
  return sectionDrop({
    name: "Deploy token",
    claimId,
    bearerToken,
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    ...overrides,
  });
}

function installSeams() {
  Object.assign(vaultHooksSeams, {
    useVaultStore: () => store,
    useVault: () => vault.current,
  });
  Object.assign(dropSeams, { createClaim, pollClaim });
}

export function installDropCeremonyHarness() {
  installSeams();
  // The Share once key is a tutorial target `sharing.drops` contributes.
  let revokeRealm = () => {};
  beforeAll(() => {
    revokeRealm = registerTutorialRealm();
  });
  afterAll(() => revokeRealm());

  beforeEach(() => {
    clearNotices();
    for (const mock of Object.values(store)) mock.mockReset();
    store.saveItem.mockResolvedValue(undefined);
    store.purgeItem.mockResolvedValue(undefined);
    createClaim.mockReset();
    createClaim.mockImplementation(async () => portableSessionFor());
    pollClaim.mockReset();
    pollClaim.mockResolvedValue("pending");
    vault.current = lockedVault();
  });

  afterEach(() => {
    clearNotices();
    cleanup();
    installSeams();
  });
}

/** The ceremony as ItemDetail drives it: open or closed, closing by `onClose`. */
export function Ceremony({
  item,
  startOpen = true,
  onClose,
}: {
  item: VaultItem;
  startOpen?: boolean;
  onClose?: () => void;
}) {
  const [open, setOpen] = useState(startOpen);
  return (
    <MemoryRouter>
      <button type="button" onClick={() => setOpen((value) => !value)}>
        toggle
      </button>
      <ShareSecretDrop
        item={item}
        open={open}
        onClose={() => {
          setOpen(false);
          onClose?.();
        }}
      />
    </MemoryRouter>
  );
}

export function expiryRow(): string {
  return (
    screen.getByText(/^(Expires|Suggested expiry)$/).closest(".frow")
      ?.textContent ?? ""
  );
}
