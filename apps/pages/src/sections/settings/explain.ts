/**
 * What each Settings tab and panel is, for `K` and `Explain` on its rail row
 * (ADR 0229). Read only when someone asks; never drawn under a row. A panel
 * without a line here still answers from its role ("Enter opens Locking.").
 *
 * Every string is a checked-in literal: nothing here names an item.
 */
const SETTINGS_EXPLAIN = new Map<string, string>(
  Object.entries({
    // Tabs
    general: "How the app looks and when it locks itself on this device.",
    keybindings:
      "Every key, gesture and macro, including the ones you changed.",
    security:
      "How this vault is sealed and unlocked: passkeys, a second step, recovery, and protections for when you are forced to open it.",
    vaults: "The vaults on this device. Each one is sealed on its own.",
    "item-types":
      "The kinds of items a vault can hold, such as logins, keys and cards. Add a pack to hold a new kind.",
    features:
      "Optional parts of the app. Nothing here runs until you turn it on.",
    integrations:
      "Outside services a feature can use, such as a sign-in provider or a backup target. Each one is off until you connect it.",
    danger: "Actions that cannot be undone, such as deleting this vault.",
    // Panels
    "settings-install":
      "Install this app on this device so it opens offline, like any other app.",
    "settings-appearance": "The theme this app uses on this device.",
    "settings-locking":
      "When the vault locks itself, and how long a copied secret stays on the clipboard.",
    "settings-keymap": "Every keyboard shortcut. Change or unbind any of them.",
    "settings-gestures": "What each touch gesture does on a phone or tablet.",
    "settings-macros":
      "Recorded key sequences you can replay with @ and a letter, or bind to a key.",
    "vault-key-protection":
      "What seals this vault's key, and how to rotate it.",
    "unlock-methods":
      "The passkeys and other ways that can open this vault. Add a second one so losing a device does not lock you out.",
    "second-step": "An extra code after unlocking, from an authenticator app.",
    recovery:
      "How to get back in if every unlock method is lost. Set this up before you need it.",
    "account-factors": "The sign-in methods on your account.",
    "duress-profiles":
      "A decoy vault that opens if you are forced to unlock. It shows only what you chose to carry.",
    "deadman-switch":
      "Releases chosen items to someone you trust if you stop unlocking this vault for a time you set.",
    travel:
      "Choose which vaults or items travel with this device, and leave the rest at home until you return.",
    "settings-delete-vault":
      "Deletes this vault from this device for good. Export it first if you may need it.",
    "settings-trash": "Items you deleted. Restore them, or empty the trash.",
    "feature-guests":
      "Lets someone use this app as a guest, without an account.",
    "instance-policy": "What the operator of this install allows or requires.",
  }),
);

/** The settings `config.yaml` file row. */
export const SETTINGS_CONFIG_EXPLAIN =
  "This tab as a file. Every switch on the page is a line here, and editing the file changes the page.";

export function settingsExplain(id: string): string | undefined {
  return SETTINGS_EXPLAIN.get(id);
}
