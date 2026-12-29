/**
 * Default Access configuration for this vault — dogfood the local IAM plane.
 *
 * Opening Access (or Identity) should already show the current person, this
 * app, this device, and configured connectors.
 * The built-in agent is in the directory and holds no standing grant.
 * Guest principals are per-session (Guest N) and live in the guest tomb only;
 * they are never a shared singleton account for connectors.
 */

import { catalogField } from "./connector-catalog.js";
import { isGuestSessionTomb } from "./duress/store/decoy-scratch.js";
import { getBundledProviders } from "./embedded-catalog.js";
import { listAccessAuditEvents } from "./local-access-audit.js";
import { ensureThisDevice } from "./local-devices.js";
import { readLocalDirectory } from "./local-directory.js";
import {
  currentOwnerPersonName,
  ensureOwnerPerson,
} from "./local-directory-bootstrap.js";
import { guestSessionPersonLocked, isGuestPersonEntry } from "./local-guest.js";
import { ensureLocalShare } from "./local-share-grants-approvals.js";
import { loadSettings } from "./settings.js";
import { standingConnectionRevoked } from "./standing-connection-grants.js";

function providerLabel(providerId: string): string {
  return (
    getBundledProviders().find((row) => row.id === providerId)?.displayName ??
    catalogField(providerId, "displayName") ??
    providerId
  );
}

/** Capability connectors that already have a provider chosen on this device. */
function configuredProviderIds(): readonly string[] {
  const map = loadSettings().capabilityConnectors;
  const ids = new Set<string>();
  for (const binding of Object.values(map)) {
    if (binding.providerId.trim()) ids.add(binding.providerId.trim());
  }
  return [...ids];
}

// Ownership and guest sessions do not require a transferable vault grant.
// Only an explicit sharing action may add access to existing or future items.
async function ensureDefaultShares(tomb: string): Promise<void> {
  const directory = await readLocalDirectory(tomb);
  const owner = directory.entries.find(
    (entry) => entry.kind === "person" && !isGuestPersonEntry(entry),
  );
  if (owner) await ensureConnectorShares(tomb, owner.id);
}

/**
 * Standing connector grants: the owner may invoke. The built-in agent gets
 * none. Guests do not receive connector use by default — operators grant
 * that on Access. A grant a person revoked on Access stays revoked.
 */
async function ensureConnectorShares(
  tomb: string,
  ownerId: string | null,
): Promise<void> {
  // An unreadable trail fails closed: it is where a person's revocations live,
  // so with it unreadable no standing connector grant is issued again. The
  // rest of the directory seeds as before; the person is not locked out of
  // Identity and Access by a damaged log, only left without a grant they may
  // have taken away.
  const trail = await listAccessAuditEvents(tomb).catch(() => null);
  if (trail === null || !ownerId) return;
  for (const providerId of configuredProviderIds()) {
    const grant = {
      resourceId: providerId,
      principalId: ownerId,
      policy: "invoke",
    };
    if (standingConnectionRevoked(trail, grant)) continue;
    await ensureLocalShare(tomb, {
      principalId: ownerId,
      resourceKind: "connection",
      resourceId: providerId,
      resourceLabel: providerLabel(providerId),
      policy: "invoke",
    });
  }
}

/**
 * Ensure the local IAM surface this app dogfoods: owner, (session) guest,
 * org, Pages app, support agent (with no standing grant), this device, and
 * the owner's connector permissions.
 */
export async function ensureDefaultAccess(tomb: string): Promise<void> {
  const personName = isGuestSessionTomb(tomb)
    ? (await guestSessionPersonLocked()).name
    : currentOwnerPersonName();
  await ensureOwnerPerson(tomb, personName);
  await ensureThisDevice(tomb);
  if (!isGuestSessionTomb(tomb)) await ensureDefaultShares(tomb);
}
