import { FIRST_ITEM_GUIDE } from "./first-vault-guide.js";
import type { GuideGoalDescriptor } from "./goal-types.js";

/** An empty vault offers the same password journey as first-time setup. */
export const FIRST_ITEM_GOAL: GuideGoalDescriptor = {
  id: "vault.item.first",
  title: "Make a new website password",
  routes: [],
  requires: ["vault.empty"],
  capabilities: ["vault.derived-records"],
  guide: FIRST_ITEM_GUIDE,
};

/**
 * Password options and pepper, kept out of the first-password walk so a new
 * person learns only name, username, save and copy. A link away.
 */
export const PASSWORD_OPTIONS_GOAL: GuideGoalDescriptor = {
  id: "vault.item.password-options",
  title: "Password options and pepper",
  routes: [],
  capabilities: ["vault.derived-records"],
  guide: [
    "guide/1",
    'goal "vault.item.password-options"',
    'say "You can change how passwords are made or add a secret part called a pepper."',
    'navigate "/vault/list"',
    'wait route "/vault/list" timeout=15000',
    'focus "vault.create" "Select New item (+) to open the editor." side=bottom',
    'wait target "vault.create" event=activate timeout=60000',
    'focus "editor.generate-password" "Generate another password replaces the suggestion." side=top',
    'focus "editor.password-options" "Open Password options." side=top',
    'wait target "editor.password-options-open" event=appear timeout=60000',
    'focus "editor.pepper-options" "Include pepper means you type an extra secret each time you paste. OpenSesame never stores it. Turn this off to copy the whole password." side=top',
    'success "If you use a pepper, add it at the same spot on the website every time. Use Copy rest for any remaining characters."',
    "end",
  ].join("\n"),
};

export const EXISTING_PASSWORD_GOAL: GuideGoalDescriptor = {
  id: "vault.item.existing",
  title: "Save an existing password",
  capabilities: ["vault.derived-records"],
  libraryOnly: true,
  routes: [],
  guide: [
    "guide/1",
    'goal "vault.item.existing"',
    'navigate "/vault/list"',
    'wait route "/vault/list" timeout=15000',
    'focus "vault.create" "Select New item (+) to add an account." side=bottom',
    'wait target "vault.create" event=activate timeout=60000',
    'success "Enter the website and username. Replace the suggestion with your password except for a secret ending. Select Save item. Type that ending after you paste."',
    "end",
  ].join("\n"),
};

export const CREATE_ITEM_GOAL: GuideGoalDescriptor = {
  id: "vault.item.create",
  title: "Add another kind of item",
  routes: [],
  guide: [
    "guide/1",
    'goal "vault.item.create"',
    'navigate "/vault/list"',
    'wait route "/vault/list" timeout=15000',
    'focus "vault.create" "Choose the type of item you want in the list, then select New item (+)." side=bottom',
    'wait target "vault.create" event=activate timeout=60000',
    'success "Enter the details and select Save item."',
    "end",
  ].join("\n"),
};
