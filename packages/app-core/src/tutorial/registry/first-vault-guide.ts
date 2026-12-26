/** The parts of the first-vault walkthrough share one title and goal. */

/**
 * The create page, walked: a password, the same again, one button. Two short
 * lines each, all a 320px phone has room for above its keyboard; the page
 * itself says what makes a good password.
 */
const CREATE_STEPS = [
  'focus "unlock.create-password" "Type a password you will remember." side=bottom',
  'focus "unlock.create-confirm" "Type it once more." side=bottom',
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
  'focus "unlock.seal-pin-entry" "Enter a PIN of 8 or more characters." side=top',
  'focus "unlock.seal-pin-confirm" "Enter the same PIN again." side=top',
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
