import { newPasswordMethod } from "@opensesame/vault-core";

/** The parts of the first-vault walkthrough share one title and goal. */

/**
 * Pepper on a brand-new account (ADR 0174). The copy line follows this draft.
 * The walk does not open pepper settings or change the product default.
 */
const NEW_ACCOUNT_INCLUDES_PEPPER = newPasswordMethod(
  "walk",
  "1970-01-01T00:00:00.000Z",
).pepper;

const COPY_PASSWORD_STEP = NEW_ACCOUNT_INCLUDES_PEPPER
  ? 'focus "item.copy-generated" "Copy the password to the clipboard. Add your pepper at the end when you use it." side=bottom'
  : 'focus "item.copy-generated" "Copy the password to the clipboard." side=bottom';

/** The create page, walked: a password, the same again, one button. */
const CREATE_STEPS = [
  'focus "unlock.create-password" "Type a password you will remember. Three or four words together work well." side=bottom',
  'wait state "guide.text-ready.unlock.create-password" is=true timeout=60000',
  'focus "unlock.create-confirm" "Type the same password again." side=bottom',
  'wait state "guide.text-ready.unlock.create-confirm" is=true timeout=60000',
  'focus "unlock.create" "Select Create my vault." side=top',
  'wait state "vault.unlocked" is=true timeout=60000',
] as const;

/**
 * Counted steps of the walk above (every presenting beat but the closing one,
 * per `planGuideSteps`). The shell's continuation resumes after them.
 */
export const FIRST_VAULT_GATE_WALK_STEPS = 3;

/** The create page's walk; the shell continues it once the vault is open. */
export function firstVaultGateGuide(): string {
  return ["guide/1", 'goal "gate.front-door"', ...CREATE_STEPS, "end"].join(
    "\n",
  );
}

/** Seal with a PIN instead: the device-key form's own fields. */
export const FIRST_VAULT_PIN_STEPS = [
  'focus "unlock.seal-pin-entry" "Type a PIN of 8 or more characters." side=top',
  'wait state "guide.text-ready.unlock.seal-pin-entry" is=true timeout=60000',
  'focus "unlock.seal-pin-confirm" "Type the same PIN again." side=top',
  'wait state "guide.text-ready.unlock.seal-pin-confirm" is=true timeout=60000',
  'focus "unlock.seal" "Select Create vault with PIN to create the vault." side=top',
  'wait state "vault.unlocked" is=true timeout=60000',
] as const;

/** Seal with a passkey: one ceremony, so its step holds until it is done. */
export const FIRST_VAULT_PASSKEY_STEPS = [
  'focus "unlock.seal-actions" "Select Create vault with passkey, then approve the prompt. If it does not work, select PIN, or Use a password instead." side=right',
  'wait state "vault.unlocked" is=true timeout=60000',
] as const;

/**
 * The first-account walk the shell continuation and the vault tour share.
 *
 * The Save step waits until the vault HOLDS an item (`vault.has-items`),
 * not for Save to be pressed or the editor to close: `activate` fires
 * before the form runs, so a rejected draft would complete the step, and
 * Cancel or Escape closes the editor without a write. Only a save that
 * actually seals makes the predicate true. The copy control exists only on
 * the saved item, so its `appear` wait follows the save as the way into the
 * copy step. A successful copy completes the walkthrough. That step names a
 * pepper only while a new account still includes one.
 */
const PASSWORD_STEPS = [
  'navigate "/vault/list"',
  'wait route "/vault/list" timeout=15000',
  'focus "vault.create" "Select New item (+) to add an account." side=bottom',
  'wait target "vault.create" event=activate timeout=60000',
  'focus "item.editor.name" "Type a name for this account." side=bottom',
  'wait state "guide.text-ready.item.editor.name" is=true timeout=60000',
  'focus "item.editor.username" "Type your username or email." side=bottom',
  'wait state "guide.text-ready.item.editor.username" is=true timeout=60000',
  'focus "item.editor.password" "Type a password, or tap generate to make one." side=top',
  // Blur or Enter on a non-empty password, and a successful generate, both
  // set this state (`PasswordControl`). It is not an activation, so the
  // focus follower does not run on the keystroke that fills the field.
  // Next stays gated until the state is true.
  'wait state "editor.password.committed" is=true timeout=60000',
  'focus "item.editor.save" "Select Save item to save this account and password." side=top',
  'wait state "vault.has-items" is=true timeout=60000',
  'wait target "item.copy-generated" event=appear timeout=60000',
  COPY_PASSWORD_STEP,
  'wait target "item.copy-generated" event=activate timeout=60000',
  'success "Copied."',
  "end",
] as const;

export const FIRST_VAULT_SHELL_GUIDE = [
  "guide/1",
  'goal "gate.front-door"',
  'say "Your vault is ready. This walkthrough creates an account, adds a password, saves it, and copies it."',
  ...PASSWORD_STEPS,
].join("\n");

export const FIRST_ITEM_GUIDE = [
  "guide/1",
  'goal "vault.item.first"',
  'say "This walkthrough creates your first account: name it, enter a username, add a password, save, and copy."',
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
