/**
 * Core-only boot (ownership.md §3, S05). Runs before the first paint and
 * before any optional code exists in this document: deployment config, the
 * plaintext boundary, the active tomb, the vault header, and the resolved
 * composition plan. Only when the plan is known does `main.tsx` import the
 * shell — so the entry chunk carries no optional system, and nothing optional
 * can run before a person's selection has been read.
 */

import { captureApprovalArrivalFromPage } from "@opensesame/app-core/lib/approvals-link.js";
import { atRestReady } from "@opensesame/app-core/lib/at-rest/key.js";
import { sealLegacyOriginFiles } from "@opensesame/app-core/lib/at-rest/origin-files-sweep.js";
import { sealLegacyWebStorage } from "@opensesame/app-core/lib/at-rest/web-storage.js";
import { collectRuntimeFacts } from "@opensesame/app-core/lib/capabilities/facts.js";
import { ensureInstallationId } from "@opensesame/app-core/lib/capabilities/installation.js";
import {
  startInvalidationWatch,
  vaultIdOf,
} from "@opensesame/app-core/lib/capabilities/invalidation.js";
import { vaultSelectionKey } from "@opensesame/app-core/lib/capabilities/keys.js";
import { compositionStore } from "@opensesame/app-core/lib/capabilities/store.js";
import {
  applyPersonalLocalPwaDefaults,
  needsPersonalLocalPwaDefaults,
} from "@opensesame/app-core/lib/capabilities/store-pwa-defaults.js";
import { captureAliasArrivalFromPage } from "@opensesame/app-core/lib/ceremony-aliases.js";
import {
  bindClaimLockReset,
  captureClaimArrivalFromPage,
} from "@opensesame/app-core/lib/claims/arrival.js";
import { deadmanBootKeys } from "@opensesame/app-core/lib/deadman/keys.js";
import { captureDeviceLinkFromPage } from "@opensesame/app-core/lib/device-link.js";
import { resumeWipeAtBoot } from "@opensesame/app-core/lib/duress/wipe/real.js";
import { restoreConfiguredIdentityAtBootIfPresent } from "@opensesame/app-core/lib/federation-configured-lazy.js";
import { isGuestVaultId } from "@opensesame/app-core/lib/guest-vault-id.js";
import { captureInteractionArrivalFromPage } from "@opensesame/app-core/lib/interactions-link.js";
import { captureInvocationArrivalFromPage } from "@opensesame/app-core/lib/invoke-link.js";
import {
  captureInviteFromPage,
  watchInviteArrivals,
} from "@opensesame/app-core/lib/join/invite.js";
import { kvHydrate } from "@opensesame/app-core/lib/kv.js";
import { lastGuestVaultId } from "@opensesame/app-core/lib/last-vault.js";
import {
  activeProject,
  listProjects,
  projectScopedKeys,
  rehydrateProjects,
} from "@opensesame/app-core/lib/projects.js";
import {
  type ParsedRuntimeConfig,
  loadRuntimeConfig,
} from "@opensesame/app-core/lib/runtime-config.js";
import { restorePacks } from "@opensesame/app-core/lib/type-packs/restore.js";
import { watchVaultTypes } from "@opensesame/app-core/lib/type-packs/watch.js";
import { recoverIncompleteGuestVaults } from "@opensesame/app-core/lib/vault/guest-vault-promotion.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import {
  migrateLegacyVaultStorage,
  tombStorageKeys,
} from "@opensesame/app-core/lib/vault/tomb-migration.js";
import {
  GUEST_TOMB,
  HEADER_PATH,
  listTombs,
  tombFileKey,
} from "@opensesame/app-core/lib/vfs.js";
import {
  hostedReplay,
  telemetryRelay,
  watchHostedOptOut,
} from "../host/telemetry-relay.js";
import { bootstrapTheme } from "../lib/theme.js";
import { bootBucket, hasBootBucket } from "./bucket.js";
import { CORE_BOOT_KEYS } from "./core-keys.js";

export type CoreBoot = Readonly<{
  runtimeConfig: ParsedRuntimeConfig;
  /** Stop the cross-context invalidation watch (tests). */
  stopWatching: () => void;
}>;

export const bootSeams = {
  now: (): string => new Date().toISOString(),
};

async function hydrateBootConfiguration(): Promise<ParsedRuntimeConfig> {
  // Read independent device records alongside deployment config. Only
  // install a file store once settings are ready, before reading headers.
  const [runtimeConfig, bucket] = await Promise.all([
    loadRuntimeConfig(),
    hasBootBucket(),
    kvHydrate([...CORE_BOOT_KEYS]),
  ]);
  // A configured provider revalidates its assertion while the local vault
  // opens. Unconfigured installations make no identity request.
  restoreConfiguredIdentityAtBootIfPresent();
  if (bucket) await bootBucket();
  return runtimeConfig;
}

/** Every arrival's bearer leaves the address bar before anything else runs. */
function captureArrivals(): void {
  // An invite's bearer leaves the address bar before anything else runs or
  // paints: history, a bookmark or a shared screen must never carry it.
  captureInviteFromPage();
  watchInviteArrivals();
  // `/delegate#token=…` is Join's invite under the link the retired
  // ceremonies app printed, and `/guest` the guest road's (ADR 0140 D5, D12): the alias
  // leaves the address here, whole, and the base opens what it named.
  captureAliasArrivalFromPage();
  // A device link's user code, and the older shapes that now open `/device`,
  // leave the address here too — before the router reads `?code=` as a
  // sign-in callback (ADR 0140 plan step 7).
  captureDeviceLinkFromPage();
  // A claim or drop link's bearer — and a drop's key — leave `/claim`'s
  // fragment the same way; the route behind unlock takes them from memory
  // (ADR 0140 plan step 8).
  captureClaimArrivalFromPage();
  // A lock purges an ownership claim (ADR 0140 D6), whatever is on screen.
  // A drop's key stays in memory so present and poll can finish while locked.
  bindClaimLockReset();
  // `/i/<ref>` and `/approve/<ref>` keep their reference in the path (it
  // authorizes nothing, ADR 0086 §3); a fragment or query that rode along
  // leaves here, and one naming credential material refuses the link
  // (ADR 0140 plan step 9).
  captureInteractionArrivalFromPage();
  captureApprovalArrivalFromPage();
  // `/invoke/<kind>`'s handle — a user code, a request id or a request URI —
  // leaves the query here and is held in memory for the hand-off, never
  // fetched (ADR 0140 plan step 10).
  captureInvocationArrivalFromPage();
}

export async function bootCore(): Promise<CoreBoot> {
  captureArrivals();
  // Every stored value is sealed under the device's at-rest key (ADR 0149):
  // wait for it, then seal whatever an older build left in the clear, before
  // anything is read or hydrated.
  await atRestReady();
  sealLegacyWebStorage("local");
  sealLegacyWebStorage("session");
  await sealLegacyOriginFiles();
  // OPFS is async and the store reads its header synchronously, so pull the
  // persisted keys into the KV cache and re-read before the first paint.
  // Deployment endpoints load before settings are first read, so an unbaked
  // static deploy still knows its Identity API without a rebuild.
  const runtimeConfig = await hydrateBootConfiguration();
  // The item types this device switched on come back from their sealed copy,
  // with no request, before anything draws a type (ADR 0165).
  await restorePacks();
  rehydrateProjects();
  // A duress wipe the page died in finishes before any header is read, so a
  // vault it had already unlisted is never offered at the unlock screen
  // (ADR 0168). Nothing happens when none began.
  await resumeWipeAtBoot();
  // A crash during guest protection may leave a reserved but unfinished tomb.
  // Recovery keeps anything with a header or an active session untouched.
  await recoverIncompleteGuestVaults(listTombs());
  // The active project's plaintext boundary is what legacy storage migrates
  // into. But the tomb the unlock screen will ask about is the guest tomb
  // when that was the last authorized account (AGENTS.md §5), so its header
  // has to be hydrated too: reading only the active project left a guest's
  // enrolled gate unreadable on reload, and the unlock form then offered a
  // road with no challenge behind it (#467).
  const tomb = activeProject().id;
  const guestTomb = lastGuestVaultId();
  await kvHydrate([
    ...projectScopedKeys(),
    ...tombStorageKeys(tomb),
    ...(guestTomb ? tombStorageKeys(guestTomb) : []),
    ...deadmanBootKeys(tomb),
    vaultSelectionKey(tomb),
    // Every vault's plaintext header, so the front door says which ones are
    // sealed. Only the active tomb's was read, and the others drew as "not
    // sealed yet" — offering to seal a fresh vault over a sealed one.
    ...listProjects().map((project) => tombFileKey(project.id, HEADER_PATH)),
    // The guest tomb is not a project, and a guest can enrol a PIN of its own.
    // The duress code is checked against every header on the device, so this
    // one is read whichever account was last, not only when it was the guest.
    tombFileKey(GUEST_TOMB, HEADER_PATH),
    // Every protected guest vault is offered at the unlock screen.
    ...listTombs()
      .filter(isGuestVaultId)
      .map((id) => tombFileKey(id, HEADER_PATH)),
  ]);
  // Move any legacy flat vault keys into the tomb before the store reads it.
  // Pre-unlock this is plaintext moves only (header params, sealed body
  // bytes); sealed config migrates on unlock.
  await migrateLegacyVaultStorage(tomb);
  vaultStore.rehydrate();
  // Types the open vault holds items of stay available whatever is switched on.
  const stopTypes = watchVaultTypes(vaultStore);
  bootstrapTheme();

  await ensureInstallationId();
  await compositionStore.boot({
    runtimeConfig,
    vaultId: vaultIdOf(vaultStore.getSnapshot()),
    facts: collectRuntimeFacts({
      activeWorkerVariant: null,
      now: bootSeams.now(),
    }),
  });
  prepareTelemetryOffer();
  const stopReportingWatch = watchHostedOptOut();
  await applyPersonalLocalPwaDefaults(compositionStore);
  const stopInvalidation = startInvalidationWatch(compositionStore);
  const stopWatching = () => {
    stopTypes();
    stopInvalidation();
    stopReportingWatch?.();
  };
  return { runtimeConfig, stopWatching };
}

function prepareTelemetryOffer() {
  const relay = telemetryRelay();
  const snapshot = compositionStore.getSnapshot();
  const plan = snapshot.plan;
  const capability = plan?.capabilities["telemetry.external"];
  if (
    !relay ||
    !(hostedReplay()
      ? snapshot.provenance === "personal-local"
      : needsPersonalLocalPwaDefaults(snapshot)) ||
    !capability?.distributed ||
    !capability.permitted ||
    !capability.runtimeSupported ||
    plan?.network.externalServices !== "allow"
  )
    return;

  const destination = document.querySelector(".boot-choice strong");
  if (destination) destination.textContent = relay;
}
