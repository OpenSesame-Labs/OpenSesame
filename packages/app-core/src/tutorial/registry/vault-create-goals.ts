import { FIRST_ITEM_GUIDE } from "./first-vault-guide.js";
import type { GuideGoalDescriptor } from "./goal-types.js";
import { isTouchGuide } from "./state.js";

/** An empty vault offers the same password journey as first-time setup. */
export const FIRST_ITEM_GOAL: GuideGoalDescriptor = {
  id: "vault.item.first",
  title: "New password",
  routes: [],
  requires: ["vault.empty"],
  capabilities: ["vault.derived-records"],
  guide: FIRST_ITEM_GUIDE,
};

/**
 * Password options and pepper, kept out of the first-password walk so a new
 * person learns only name, username, generate, save and copy. A link away.
 */
export const PASSWORD_OPTIONS_GOAL: GuideGoalDescriptor = {
  id: "vault.item.password-options",
  title: "Password options and pepper",
  routes: [],
  capabilities: ["vault.derived-records"],
  guide: [
    "guide/1",
    'goal "vault.item.password-options"',
    'say "Password options choose how a generated password is made. Pepper is a secret of your own that OpenSesame never stores."',
    'navigate "/vault/list"',
    'wait route "/vault/list" timeout=15000',
    'focus "vault.create" "Select New item (+) to open the editor." side=bottom',
    'wait target "vault.create" event=activate timeout=60000',
    'focus "editor.password-options" "Open Password options." side=top',
    'wait target "editor.password-options-open" event=appear timeout=60000',
    'focus "editor.pepper-options" "Pepper is added at its position each time you use the password. Turn it on or off here." side=top',
    'success "Save the account to keep these choices."',
    "end",
  ].join("\n"),
};

export const CREATE_ITEM_GOAL: GuideGoalDescriptor = {
  id: "vault.item.create",
  title: "Add an item",
  routes: [],
  get guide() {
    return [
      "guide/1",
      'goal "vault.item.create"',
      'say "Items are encrypted on this device before they are saved."',
      'navigate "/vault/list"',
      'wait route "/vault/list" timeout=15000',
      isTouchGuide()
        ? 'focus "vault.create" "Select New item to open the editor. The current filter chooses the item type. Nothing is stored until you save." side=bottom'
        : 'focus "vault.create" "Select New item to open the editor. The current filter chooses the item type. Nothing is stored until you save. Press n in the list to open New item." side=bottom',
      'wait target "vault.create" event=activate timeout=60000',
      'success "Name the item, enter its details and select Save."',
      "end",
    ].join("\n");
  },
};
