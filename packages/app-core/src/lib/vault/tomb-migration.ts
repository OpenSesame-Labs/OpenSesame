import {
  type BoundaryValue,
  isBoolean,
  isJsonObject,
} from "@opensesame/os-domain";
import { DEVICE_IDENTITY_KEY_PATH } from "@opensesame/vault-core";
/**
 * Legacy → tomb migration (ADR 0063). Every vault is a tomb; the encrypted
 * VFS (`lib/vfs.ts`) holds what flat KV keys and web storage used to hold.
 *
 * Two idempotent phases, each gated by the plaintext `tomb/<name>/migrated.v1`
 * marker and safe to re-run after a crash (marker unset → re-run; every step
 * no-ops when its legacy source is already gone):
 *
 * - Phase B, `migrateLegacyVaultStorage` — pre-unlock, plaintext moves only.
 *   The legacy scoped header/body keys become `tomb/<name>/header`
 *   (plaintext params by design) and `tomb/<name>/body` (already store-sealed
 *   — the bytes move unchanged, no key needed).
 * - Phase C, `hydrateAndMigrateTombOnUnlock` — on unlock, with the tomb key
 *   available. Legacy prefs, the IdP registry (leaves localStorage), the
 *   projects list, and the org profile (leaves sessionStorage) are sealed
 *   into `tomb/<name>/config/*`, the legacy copies are deleted, and each
 *   module hydrates its in-memory view from the VFS.
 *
 * Stays plaintext by design (documented boundary): boot endpoints
 * (`settings.v1`), the vault header, lockout counters, tomb names.
 */

import { isIsolatedGuestVaultId } from "../guest-vault-id.js";
import {
  IDP_REGISTRY_CONFIG_PATH,
  clearLegacyIdpRegistry,
  discardIdpRegistry,
  hydrateIdpRegistryFromVfs,
  readLegacyIdpRegistry,
} from "../idp-registry.js";
import { kvHydrate } from "../kv.js";
import {
  ORG_PROFILE_CONFIG_PATH,
  clearLegacyOrgProfile,
  discardOrgProfile,
  hydrateOrgProfileFromVfs,
  readLegacyOrgProfile,
} from "../orgs.js";
import {
  PROJECTS_CONFIG_PATH,
  hydrateProjectsFromVfs,
  migrateProjectsToVfs,
  rehydrateProjects,
  scopedKey,
} from "../projects.js";
import {
  BODY_PATH,
  HEADER_PATH,
  INDEX_PATH,
  MIGRATION_MARKER_PATH,
  SEAL_BOUND_MARKER_PATH,
  ensureIndexed,
  lockTomb,
  readPlaintextFile,
  tombFileKey,
  vfsSeams,
  writeFile,
  writePlaintextFile,
} from "../vfs.js";
import { GUEST_DELETE_JOURNAL } from "../vfs-guest-deletion.js";
import { enqueueTombWrite } from "../vfs-shared-write.js";
import { vfsFlushWrites } from "../vfs-write-order.js";
import { LOCAL_COPY_PATH } from "./offline-backup-file.js";
import { PREFS_CONFIG_PATH, PREFS_SOURCE_CONFIG_PATH } from "./prefs-io.js";
import { retireUnusedConnectionConfigs } from "./retired-config.js";

/** Legacy flat-KV base keys (still scoped per project via `scopedKey`). */
export const LEGACY_HEADER_KEY = "vault.header.v1";
export const LEGACY_BODY_KEY = "vault.body.v1";
// gitleaks:allow -- storage key name, not a credential
export const LEGACY_PREFS_KEY = "vault.prefs.v1"; // gitleaks:allow -- storage key name, not a credential

type TombMigrationMarker = { v: 1; storage: boolean; config: boolean };

function readMarker(tomb: string): TombMigrationMarker {
  const raw = readPlaintextFile(tomb, MIGRATION_MARKER_PATH);
  if (!raw) return { v: 1, storage: false, config: false };
  try {
    const parsed: BoundaryValue = JSON.parse(raw);
    if (!isJsonObject(parsed)) return { v: 1, storage: false, config: false };
    return {
      v: 1,
      storage: isBoolean(parsed.storage) ? parsed.storage : false,
      config: isBoolean(parsed.config) ? parsed.config : false,
    };
  } catch {
    return { v: 1, storage: false, config: false };
  }
}

async function writeMarker(
  tomb: string,
  marker: TombMigrationMarker,
): Promise<void> {
  await writePlaintextFile(tomb, MIGRATION_MARKER_PATH, JSON.stringify(marker));
}

/**
 * Tomb paths the boot path hydrates before first paint: everything the
 * locked vault may read — the plaintext header, the (sealed) body, and the
 * migration marker. Config and the index stay untouched until unlock.
 */
export function tombStorageKeys(tomb: string): string[] {
  return [
    tombFileKey(tomb, HEADER_PATH),
    tombFileKey(tomb, BODY_PATH),
    tombFileKey(tomb, MIGRATION_MARKER_PATH),
    tombFileKey(tomb, SEAL_BOUND_MARKER_PATH),
  ];
}

/**
 * Tomb paths hydrate-on-unlock and wipe-on-destroy: the sealed index and
 * every config file. New identity/access files must be listed here or a
 * guest session leaves ciphertext the next key cannot open.
 */
function tombSessionKeys(tomb: string): string[] {
  return [
    INDEX_PATH,
    GUEST_DELETE_JOURNAL,
    PREFS_CONFIG_PATH,
    PREFS_SOURCE_CONFIG_PATH,
    IDP_REGISTRY_CONFIG_PATH,
    PROJECTS_CONFIG_PATH,
    ORG_PROFILE_CONFIG_PATH,
    "config/age-keys",
    "config/yubikey",
    "config/aws-kms",
    "config/azure-key-vault-keys",
    "config/gcp-kms",
    "config/activity-log",
    "config/identity-directory",
    "config/identity-devices",
    "config/identity-shares",
    "config/identity-share-approvals",
    "config/identity-grants",
    "config/identity-sessions",
    "config/identity-credentials",
    "config/identity-agent-keys",
    "config/identity-applications",
    "config/identity-requests",
    // The subject each local application knows a principal by. Left behind,
    // it would sit as ciphertext the next vault's key cannot open.
    "config/identity-pairwise-subjects",
    // What this device decided and what it said it would do about it
    // (ADR 0162): the audit of connector grants, the receipts and the list of
    // receipts not yet written, and where the person wants to be told.
    "config/access-audit",
    "config/device-receipts",
    "config/device-receipts-pending",
    "config/local-notifications",
    "config/guest-person",
    "config/guest-github-app",
    "promotion.v1",
    "config/siop-keys",
    DEVICE_IDENTITY_KEY_PATH,
    "config/tailnet-drive",
  ].map((path) => tombFileKey(tomb, path));
}

/**
 * Phase B — move the legacy scoped vault header/body keys into the tomb.
 * Pre-unlock safe: the header is plaintext params and the body is already
 * sealed, so both move verbatim with no key. Idempotent via the marker.
 */
export async function migrateLegacyVaultStorage(tomb: string): Promise<void> {
  const marker = readMarker(tomb);
  if (marker.storage) return;

  // The tomb name IS the legacy project id (1:1), so the legacy scoped key
  // scheme addresses the same vault.
  const legacyHeader = vfsSeams.readRaw(scopedKey(LEGACY_HEADER_KEY, tomb));
  if (legacyHeader !== null) {
    await writePlaintextFile(tomb, HEADER_PATH, legacyHeader);
    await vfsSeams.deleteRaw(scopedKey(LEGACY_HEADER_KEY, tomb));
  }

  const legacyBody = vfsSeams.readRaw(scopedKey(LEGACY_BODY_KEY, tomb));
  if (legacyBody !== null) {
    // Store-sealed ciphertext: the bytes move unchanged (content unchanged,
    // location changes). The sealed index is reconciled on unlock.
    await vfsSeams.writeRaw(tombFileKey(tomb, BODY_PATH), legacyBody);
    await vfsSeams.deleteRaw(scopedKey(LEGACY_BODY_KEY, tomb));
  }

  await writeMarker(tomb, { ...marker, storage: true });
}

const utf8 = new TextEncoder();

/**
 * Phase C — seal legacy config into the tomb and hydrate every module's
 * in-memory view from the VFS. Runs on unlock, when the tomb key exists.
 */
export async function hydrateAndMigrateTombOnUnlock(
  tomb: string,
  check: () => void = () => {},
): Promise<void> {
  check();
  await kvHydrate(tombSessionKeys(tomb));
  check();
  await retireUnusedConnectionConfigs(tomb);
  check();

  const marker = readMarker(tomb);
  // A new guest never adopts global legacy configuration from another vault.
  if (!marker.config && !isIsolatedGuestVaultId(tomb)) {
    const legacyPrefs = vfsSeams.readRaw(scopedKey(LEGACY_PREFS_KEY, tomb));
    if (legacyPrefs !== null) {
      await writeFile(tomb, PREFS_CONFIG_PATH, utf8.encode(legacyPrefs));
      check();
      await vfsSeams.deleteRaw(scopedKey(LEGACY_PREFS_KEY, tomb));
      check();
    }

    const legacyRegistry = readLegacyIdpRegistry();
    if (legacyRegistry !== null) {
      await writeFile(
        tomb,
        IDP_REGISTRY_CONFIG_PATH,
        utf8.encode(legacyRegistry),
      );
      check();
      clearLegacyIdpRegistry();
    }

    // The projects list seals into this tomb's config; the plaintext
    // `projects.v1` shrinks to the boot pointer (the active tomb name).
    await migrateProjectsToVfs(tomb, check);
    check();

    const legacyProfile = readLegacyOrgProfile();
    if (legacyProfile !== null) {
      await writeFile(
        tomb,
        ORG_PROFILE_CONFIG_PATH,
        utf8.encode(legacyProfile),
      );
      check();
      clearLegacyOrgProfile();
    }

    // Phase B moved the body without a key, so it never reached the sealed
    // index — record it now that the index can be written.
    await ensureIndexed(tomb, BODY_PATH);
    check();

    await writeMarker(tomb, { ...marker, config: true });
    check();
  }

  await hydrateIdpRegistryFromVfs(tomb, check);
  check();
  await hydrateProjectsFromVfs(tomb, check);
  check();
  await hydrateOrgProfileFromVfs(tomb, check);
  check();
}

/**
 * Drop every decrypted config cache on lock: the registry, the projects
 * list, and the org profile become unreadable until the next unlock.
 */
export function discardTombCaches(): void {
  discardIdpRegistry();
  discardOrgProfile();
  rehydrateProjects();
}

/**
 * Wipe a tomb's sealed area after its vault is destroyed. The vault key is
 * unrecoverable at that point, so everything sealed under it — the index,
 * the config files — is unreadable ciphertext; leaving it would break a
 * fresh vault created in the same tomb (its key cannot open the old index).
 * The migration marker goes too, so the next vault starts from a clean slate.
 */
/** Drop a vault body whose key is already gone. The index is not revised. */
export async function discardVaultBody(tomb: string): Promise<void> {
  await enqueueTombWrite(tomb, tombFileKey(tomb, INDEX_PATH), async () => {
    await vfsSeams.deleteRaw(tombFileKey(tomb, BODY_PATH));
  });
}

export async function wipeTombOnDestroy(tomb: string): Promise<void> {
  // A sealed write that already holds this key has to finish, and then the
  // files go. One that has not taken the key finds the tomb locked and does
  // not seal a fresh index under the key this wipe is retiring.
  lockTomb(tomb);
  await vfsFlushWrites();
  await Promise.all(
    [
      ...tombSessionKeys(tomb),
      tombFileKey(tomb, LOCAL_COPY_PATH),
      tombFileKey(tomb, MIGRATION_MARKER_PATH),
      tombFileKey(tomb, SEAL_BOUND_MARKER_PATH),
    ].map((key) => vfsSeams.deleteRaw(key)),
  );
}
