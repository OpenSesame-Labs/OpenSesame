/** The parts of the first-vault walkthrough share one title and goal. */
import { isCreatableItemKind } from "../../lib/item-kinds.js";
import { isKnownGuidePredicate, readGuidePredicate } from "./state.js";

declare const __GATE_SETUP_ROAD__: string;

/** The setup roads the first-vault gate tour can name, one per build. */
export const FIRST_VAULT_SETUP_ROADS = [
  "default",
  "minimal",
  "full",
  "custom",
] as const;
type FirstVaultSetupRoad = (typeof FIRST_VAULT_SETUP_ROADS)[number];

const FIRST_VAULT_SETUP_ROAD_COPY = {
  default: {
    target: "setup.default",
    text: "Select Default. You can change these features later.",
  },
  minimal: {
    target: "setup.minimal",
    text: "Select Minimal. Plain secrets and files only; turn on more types later in Settings.",
  },
  full: {
    target: "setup.full",
    text: "Select Full. Everything this build can run, switched on.",
  },
  custom: {
    target: "setup.custom",
    text: "Select Custom. Pick each capability yourself, one tab at a time.",
  },
} as const satisfies Record<
  FirstVaultSetupRoad,
  { readonly target: string; readonly text: string }
>;

function parseInjectedSetupRoad(raw: string): FirstVaultSetupRoad | null {
  switch (raw) {
    case "custom":
    case "full":
    case "minimal":
    case "default":
      return raw;
    default:
      return null;
  }
}

/** Pages injects `__GATE_SETUP_ROAD__`; unit runners that omit it fall back below. */
function injectedSetupRoadRaw(): string {
  try {
    return __GATE_SETUP_ROAD__.trim();
  } catch (error) {
    if (error instanceof ReferenceError) return "";
    throw error;
  }
}

/** The setup road the first-vault gate tour names on this build. */
export function firstVaultSetupRoad(): FirstVaultSetupRoad {
  const injected = parseInjectedSetupRoad(injectedSetupRoadRaw());
  if (injected) return injected;
  if (!isCreatableItemKind("account")) return "minimal";
  if (isCreatableItemKind("environment")) return "full";
  return "default";
}

function firstVaultSetupGuideSteps(road: FirstVaultSetupRoad): string[] {
  const { target, text } = FIRST_VAULT_SETUP_ROAD_COPY[road];
  const steps = [`focus "${target}" "${text}" side=bottom`];
  // Minimal asks once before it commits, so the step holds until the choice
  // has landed on the sign-in screen rather than on the first tap of the road.
  steps.push(
    road === "minimal"
      ? 'wait target "unlock.local-only" event=appear timeout=60000'
      : `wait target "${target}" event=activate timeout=60000`,
  );
  if (road === "custom") {
    steps.push('wait target "unlock.local-only" event=appear timeout=60000');
  }
  return steps;
}

export const FIRST_VAULT_PIN_STEPS = [
  'focus "unlock.seal-pin-entry" "Enter a PIN for this device." side=top',
  'focus "unlock.seal-pin-confirm" "Confirm your PIN." side=top',
  'focus "unlock.seal-ack" "Confirm that this vault cannot be recovered if you lose the PIN." side=top',
  'focus "unlock.seal" "Select Seal with PIN to create the vault." side=top',
] as const;

export const FIRST_VAULT_SEAL_INSTRUCTION =
  "Accept the recovery notice and select Seal with passkey, if available. If it fails or is unavailable, select PIN.";

/** Every first-vault road is the same walk as far as the seal decision. */
const ROAD_TO_SEAL = [
  'focus "unlock.local-only" "Select Use without an account to keep this vault on this device." side=top',
  'wait target "unlock.local-only" event=activate timeout=60000',
  'wait target "unlock.methods" event=appear timeout=60000',
] as const;

const SEAL_DECISION = `focus "unlock.seal-actions" "${FIRST_VAULT_SEAL_INSTRUCTION}" side=right`;

/** PIN seal continuation after the passkey-first seal decision. */
export const FIRST_VAULT_PIN_SEAL_ROAD = [
  'wait target "unlock.seal-pin-entry" event=appear timeout=60000',
  ...FIRST_VAULT_PIN_STEPS,
  'wait state "vault.unlocked" is=true timeout=60000',
] as const;

/** @deprecated use {@link firstVaultSealRoadSteps} at guide build time */
export const FIRST_VAULT_SEAL_ROAD = FIRST_VAULT_PIN_SEAL_ROAD;

/**
 * The seal continuation every build authors, passkey builds included. The
 * decision names PIN as what to select when the passkey fails or is
 * unavailable, so the PIN beats are written after it on every road; they
 * present only to the person who selects PIN, and a passkey that seals
 * unlocks the vault first. Leaving them out of a count belongs to
 * `firstVaultInitialGateSteps` alone: a walk that dropped them here and then
 * subtracted them again would count the seal twice.
 */
export function firstVaultSealRoadSteps(): readonly string[] {
  return FIRST_VAULT_PIN_SEAL_ROAD;
}

export function firstVaultPasskeyAvailable(): boolean {
  return (
    isKnownGuidePredicate("vault.seal-passkey") &&
    readGuidePredicate("vault.seal-passkey")
  );
}

/**
 * The count a gate walk shows. Where a passkey can seal, the PIN beats come
 * out once — here, never in the authored guide, which keeps them on every
 * build — so the number on a list row and in the coach is the walk the person
 * is expected to take. A walk shorter than the PIN beats is left as it is.
 */
export function firstVaultInitialGateSteps(
  steps: number,
  passkey = firstVaultPasskeyAvailable(),
): number {
  return passkey && steps > FIRST_VAULT_PIN_STEPS.length
    ? steps - FIRST_VAULT_PIN_STEPS.length
    : steps;
}

/**
 * The door's first-vault walk: the same road as the sign-in continuation,
 * reached from the front door's own two steps. Selecting PIN opens its steps;
 * a successful passkey unlock hands off directly to the password walk. The
 * walk names the road this build takes unless one is given.
 */
export function firstVaultGateGuide(
  road: FirstVaultSetupRoad = firstVaultSetupRoad(),
): string {
  return [
    "guide/1",
    'goal "gate.front-door"',
    'focus "unlock.setup" "Select Set up your own to create a vault and password." side=bottom',
    'wait target "unlock.setup" event=activate timeout=60000',
    ...firstVaultSetupGuideSteps(road),
    ...ROAD_TO_SEAL,
    SEAL_DECISION,
    ...firstVaultSealRoadSteps(),
    "end",
  ].join("\n");
}

/**
 * The sign-in continuation the gate hands the seal ceremony. It shares the
 * seal road with the door's own walk (`firstVaultGateGuide`).
 */
export function firstVaultSignInGuide(): string {
  return [
    "guide/1",
    'goal "gate.front-door"',
    ...ROAD_TO_SEAL,
    SEAL_DECISION,
    ...firstVaultSealRoadSteps(),
    "end",
  ].join("\n");
}

/**
 * Counted steps of the authored first-vault walks (every presenting beat but
 * the closing one, per `planGuideSteps`). Both seal roads author the same
 * beats, PIN fields included, so the sign-in continuation measures six and
 * the door's own walk eight on every build; the pages shell's gate handoff
 * keys off these. Where a passkey seals, the number shown is two, after
 * `firstVaultInitialGateSteps` has left the PIN fields out once. Re-author a
 * walk and these move with it.
 */
export const FIRST_VAULT_DOOR_STEPS = 2;
export const FIRST_VAULT_SIGN_IN_PIN_STEPS = 6;
/** The passkey road presents the same continuation without the PIN seal fields. */
export const FIRST_VAULT_SIGN_IN_PASSKEY_STEPS =
  FIRST_VAULT_SIGN_IN_PIN_STEPS - FIRST_VAULT_PIN_STEPS.length;
/** The door's whole walk on the PIN road: the resume fallback when no tour is live to measure. */
export const FIRST_VAULT_GATE_WALK_STEPS = 8;

/**
 * The password walk every first-vault road shares.
 *
 * The Save step waits until the vault HOLDS an item (`vault.has-items`),
 * not for Save to be pressed or the editor to close: `activate` fires
 * before the form runs, so a rejected draft would complete the step, and
 * Cancel or Escape closes the editor without a write. Only a save that
 * actually seals makes the predicate true. The copy control exists only on
 * the saved item, so its `appear` wait follows the save as the way into the
 * copy step. A successful copy completes the walkthrough.
 */
const PASSWORD_STEPS = [
  'navigate "/vault/list"',
  'wait route "/vault/list" timeout=15000',
  'focus "vault.create" "Select New item (+) to add an account." side=bottom',
  'wait target "vault.create" event=activate timeout=60000',
  'focus "item.editor.name" "Name the account. Select Next." side=bottom',
  'focus "editor.password-options" "Open Password options." side=top',
  'wait target "editor.password-options-open" event=appear timeout=60000',
  'focus "editor.pepper-options" "Pepper is your own secret, added when using the password. Turn it off for this walkthrough. Select Next." side=top',
  'focus "editor.generate-password" "Select Generate another password." side=top',
  'wait target "editor.generate-password" event=activate timeout=60000',
  'focus "item.editor.save" "Select Save item to save this account and password." side=top',
  'wait state "vault.has-items" is=true timeout=60000',
  'wait target "item.copy-generated" event=appear timeout=60000',
  'focus "item.copy-generated" "Copy the password. If pepper is on, add your secret at its position. Paste each part before copying the next." side=bottom',
  'wait target "item.copy-generated" event=activate timeout=60000',
  'success "Copied. Add your secret if pepper is on."',
  "end",
] as const;

export const FIRST_VAULT_SHELL_GUIDE = [
  "guide/1",
  'goal "gate.front-door"',
  'say "Your vault is ready. Next, create an account and copy its password."',
  ...PASSWORD_STEPS,
].join("\n");

export const FIRST_ITEM_GUIDE = [
  "guide/1",
  'goal "vault.item.first"',
  'say "Create your first account, generate a password, and copy it."',
  ...PASSWORD_STEPS,
].join("\n");

export const FIRST_VAULT_PACK_GUIDE = [
  "guide/1",
  'goal "gate.front-door"',
  'navigate "/settings/item-types"',
  'wait route "/settings/item-types" timeout=15000',
  'focus "settings.account-pack" "Turn on Account to add password accounts to this vault." side=bottom',
  'wait target "settings.account-ready" event=appear timeout=60000',
  ...PASSWORD_STEPS,
].join("\n");
