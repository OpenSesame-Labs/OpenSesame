import { ACCOUNT_FIELDS, FIRST_ITEM_GUIDE } from "./first-vault-guide.js";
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
 * Password options, kept out of the first-password walk so a new
 * person learns only name, username, save and copy. A link away.
 */
export const PASSWORD_OPTIONS_GOAL: GuideGoalDescriptor = {
  id: "vault.item.password-options",
  title: "Password options",
  routes: [],
  capabilities: ["vault.derived-records"],
  guide: [
    "guide/1",
    'goal "vault.item.password-options"',
    'say "Choose how to make passwords and whether to type part yourself."',
    'navigate "/vault/list"',
    'wait route "/vault/list" timeout=15000',
    'focus "vault.create" "Select New item (+) to open the editor." side=bottom',
    'wait target "vault.create" event=activate timeout=60000',
    'focus "editor.generate-password" "Generate another password replaces the suggestion." side=top',
    'focus "editor.password-options" "Open Password options." side=top',
    'wait target "editor.password-options-open" event=appear timeout=60000',
    'focus "editor.pepper-options" "Turn this on to type part of the password yourself each time. OpenSesame never stores that part." side=top',
    'success "Type your part in the same place each time. Select Copy rest for any remaining characters."',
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
    ...ACCOUNT_FIELDS,
    'focus "item.editor.password" "Enter your existing password without your secret ending. Select Next." side=top',
    'wait target "item.editor.save" event=ready timeout=60000',
    'focus "item.editor.save" "Select Save item." side=top',
    'wait target "item.editor.save" event=activate timeout=60000',
    'success "Type your secret ending after you paste the saved part."',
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
    'focus "item.editor.name" "Enter the item details. Select Next." side=bottom',
    'focus "item.editor.save" "Select Save item." side=top',
    'wait target "item.editor.save" event=activate timeout=60000',
    "end",
  ].join("\n"),
};
