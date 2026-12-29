/** What a vault is called on screen, and the facts its row may show. */

import {
  type OrgVaultRef,
  formatOrgVaultRef,
  parseOrgVaultRef,
} from "@opensesame/os-domain";
import type { VaultHeader } from "@opensesame/vault-core";
import { isGuestVaultId } from "./guest-vault-id.js";
import {
  PERSONAL_PROJECT_ID,
  type PagesProject,
  activeProject,
} from "./projects.js";
import { vaultStore } from "./vault/store.js";
import type { DeviceVault } from "./vaults-guest.js";
import { guestVaultLabel, localVaultName } from "./vaults-local-name.js";

/**
 * What a vault is called on screen. Before unlock a project's name is sealed
 * inside it, so its label is the tomb kind and the tail of its id — enough to
 * tell two apart, and nothing that was ever typed as a name.
 */
export function vaultLabel(project: Pick<PagesProject, "id" | "name">): string {
  if (project.id === PERSONAL_PROJECT_ID) return "personal";
  if (isGuestVaultId(project.id)) return "session";
  if (project.name && project.name !== project.id) return project.name;
  return `project · ${project.id.replace(/^prj_/, "").slice(-4)}`;
}

/**
 * What the open vault is called — the prompt's name for it, so the list's
 * status line and the prompt never disagree (`guest-2` above, `personal:/`
 * below was one vault under two names).
 */
export function openVaultLabel(): string {
  const snapshot = vaultStore.getSnapshot();
  if ((snapshot.guest || isGuestVaultId(snapshot.tomb)) && !snapshot.decoy)
    return guestVaultLabel();
  const project = activeProject();
  return localVaultName(project.id) || vaultLabel(project);
}

/**
 * The address a tomb header published, or null when it is missing or does
 * not parse. The header field is plaintext metadata; this re-checks it.
 */
export function publishedAddressOf(
  header: VaultHeader | null,
): OrgVaultRef | null {
  const raw = header?.publishedAddress;
  if (!raw) return null;
  if (raw.ownerKind !== "user" && raw.ownerKind !== "organization") return null;
  const parsed = parseOrgVaultRef(`${raw.owner}/${raw.slug}`, raw.ownerKind);
  return parsed.ok ? parsed.ref : null;
}

/** `owner/slug` for a row that carries an address, else nothing. */
export function vaultAddressLabel(
  vault: Pick<DeviceVault, "address">,
): string | null {
  return vault.address ? formatOrgVaultRef(vault.address) : null;
}

/** `sealed 14 Aug 2026`, or nothing for a tomb that was never sealed. */
export function describeSealedAt(sealedAt: string | null): string | null {
  if (!sealedAt) return null;
  const date = new Date(sealedAt);
  if (Number.isNaN(date.getTime())) return null;
  return `sealed ${date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  })}`;
}
