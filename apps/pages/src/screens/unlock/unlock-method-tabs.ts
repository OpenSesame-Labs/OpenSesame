import {
  type UnlockTabId,
  capsuleRecordsFor,
  listProtectorUnlockTabs,
} from "@opensesame/app-core/lib/vault/protection/unlock-protector-methods.js";
import {
  listAvailableUnlockMethods,
  preferredUnlockMethod,
} from "@opensesame/app-core/lib/vault/unlock-methods.js";
import { tabsThatCarryArmedPrf } from "@opensesame/app-core/screens/unlock/unlock-prf-trigger.js";
import type { VaultHeader } from "@opensesame/vault-core";

type Header = VaultHeader | null | undefined;

/** A password or PIN tab is not a way to open the header. */
function isLegacyUnlockTab(tab: UnlockTabId): boolean {
  return tab === "password" || tab === "pin";
}

/** Password and PIN wraps never open a vault header. */
function withoutLegacyWraps(tabs: readonly UnlockTabId[]): UnlockTabId[] {
  return tabs.filter((tab) => !isLegacyUnlockTab(tab));
}

/**
 * The tabs the unlock screen draws. A returning vault offers the challenges
 * it enrolled, except a password or PIN wrap: those do not open the header.
 * A passkey enrolled beside a PIN or password record stays. Beside them, the
 * manifest's protectors that open the vault from material nothing sealed
 * inside it holds (ADR 0152). A road that cannot carry an armed
 * `prf_and_code` duress trigger is not drawn.
 */
export function unlockMethodTabs(input: {
  firstRun: boolean;
  header: Header;
  passkeyOk: boolean;
}): UnlockTabId[] {
  if (input.firstRun) {
    // First-run seal is passkey-only. The tab stays when `passkeyOk` is
    // false, so the host note has a place to sit. An empty list with a
    // passkey fallback is a trap: the form acts on a method it does not draw.
    return ["passkey"];
  }
  const own: UnlockTabId[] = listAvailableUnlockMethods(input.header);
  return withoutLegacyWraps(
    tabsThatCarryArmedPrf(
      [
        ...own,
        ...listProtectorUnlockTabs(input.header).filter(
          (tab) => !own.includes(tab),
        ),
      ],
      input.header,
    ),
  );
}

/**
 * A sealed vault whose only header wraps are a password, a PIN, or both.
 * Tabs omit those wraps, so the screen would otherwise look keyless. The
 * road in is a new passkey seal. A passkey enrolled beside a PIN record is
 * not this case: the PIN is auxiliary and the passkey still opens the vault.
 * A recovery key recorded in the header is an opener too: replacing the wrap
 * would destroy a vault a road here can open.
 */
export function passwordWrapOnly(input: {
  firstRun: boolean;
  header: Header;
  methods: readonly UnlockTabId[];
}): boolean {
  if (input.firstRun) return false;
  const enrolled = listAvailableUnlockMethods(input.header);
  if (enrolled.includes("passkey")) return false;
  if (capsuleRecordsFor(input.header, "recovery").length > 0) return false;
  if (input.methods.some((tab) => !isLegacyUnlockTab(tab))) return false;
  return enrolled.includes("password") || enrolled.includes("pin");
}

/** The tab a screen opens on: the preferred one when it is drawn at all. */
export function fallbackUnlockMethod(input: {
  firstRun: boolean;
  header: Header;
  passkeyOk: boolean;
  methods: readonly UnlockTabId[];
}): UnlockTabId {
  if (input.firstRun) return "passkey";
  const open = withoutLegacyWraps(input.methods);
  const preferred = preferredUnlockMethod(input.header);
  if (preferred === "password" || preferred === "pin") {
    if (open.includes("passkey")) return "passkey";
    if (open.includes("recovery")) return "recovery";
    if (open.length > 0) return open[0] ?? "passkey";
  } else if (preferred && open.includes(preferred)) {
    return preferred;
  } else if (open.length > 0) {
    return open[0] ?? "passkey";
  }
  // Nothing is drawn. A confirmed recreate names the passkey. When the
  // host cannot seal (`passkeyOk` is false), the screen does not submit
  // this name: the note shows the host road or delete.
  return "passkey";
}

/** The tab the form acts on: never a passkey the vault did not enroll. */
export function resolveActiveUnlockMethod(input: {
  passwordOnly: boolean;
  pickedMethod: UnlockTabId;
  methods: readonly UnlockTabId[];
}): UnlockTabId {
  if (input.passwordOnly) return "passkey";
  const open = withoutLegacyWraps(input.methods);
  if (
    input.pickedMethod !== "password" &&
    input.pickedMethod !== "pin" &&
    open.includes(input.pickedMethod)
  ) {
    return input.pickedMethod;
  }
  if (open.includes("passkey")) return "passkey";
  if (open.includes("recovery")) return "recovery";
  return open[0] ?? "passkey";
}
