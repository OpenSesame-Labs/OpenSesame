/**
 * Tutorials for what a person does with an item that is already in the vault:
 * find it, mark it, edit it, copy from it, set it aside, and see the vaults a
 * device holds (ADR 0163 §6).
 *
 * A tour points at the item's own controls, so it opens the pane of an item
 * (`/vault/item`) and, for the trash, the trash itself (`/vault/trash`); both
 * are places a tour may name without naming an item (`vault-routes.ts`). They
 * need an item to open, so they are offered only where `vault.has-items`
 * holds. The accounts filter and the username and password copy keys exist
 * only while the vault holds an account (`vault.has-account`). A minimal
 * install can seed a secret and nothing else, so those tours stay off there.
 * Trash and delete forever are locked keys (ADR 0156): the tours point
 * at them, and at restore beside them, say what they do, and never press or
 * bind one.
 *
 * Every string is a checked-in literal: nothing here names an item.
 */

import type { GuideGoalDescriptor } from "./goal-types.js";
import {
  isKnownGuidePredicate,
  isTouchGuide,
  readGuidePredicate,
} from "./state.js";
import { resolveGuideTargetElement } from "./targets.js";

const NEEDS_ITEM = ["vault.has-items"] as const;
const NEEDS_ACCOUNT = ["vault.has-items", "vault.has-account"] as const;

function narrowFilters(): boolean {
  return (
    isKnownGuidePredicate("shell.narrow") && readGuidePredicate("shell.narrow")
  );
}

function openFilters(target: string): readonly string[] {
  if (
    resolveGuideTargetElement("vault.filter") &&
    resolveGuideTargetElement(target)
  )
    return [];
  return [
    'focus "vault.filter" "Select the current filter to see the options." side=bottom',
    'wait target "vault.filter" event=activate timeout=30000',
  ];
}

export const VAULT_ITEM_GOALS: readonly GuideGoalDescriptor[] = [
  {
    id: "vault.item.find",
    title: "Find a saved password or item",
    routes: [],
    libraryOnly: true,
    requires: NEEDS_ITEM,
    get guide() {
      const phone = isTouchGuide();
      const narrow = narrowFilters();
      return [
        "guide/1",
        'goal "vault.item.find"',
        'say "Search by website or item name. Never type your password here."',
        narrow ? 'navigate "/vault/list"' : 'navigate "/vault"',
        narrow
          ? 'wait route "/vault/list" timeout=15000'
          : 'wait route "/vault" timeout=15000',
        phone
          ? 'focus "shell.command-bar" "Tap the bar. Type /? and a space, then the site name. For example, type /? bank." side=bottom'
          : 'focus "shell.command-bar" "Press / to start a search. Type the website name." side=bottom',
        'wait target "shell.command-bar" event=ready timeout=60000',
        'success "Open the matching item. If it is missing, choose All items and try again."',
        "end",
      ].join("\n");
    },
  },
  {
    id: "vault.item.accounts",
    title: "Show only accounts",
    routes: [],
    libraryOnly: true,
    requires: NEEDS_ACCOUNT,
    get guide() {
      const narrow = narrowFilters();
      return [
        "guide/1",
        'goal "vault.item.accounts"',
        'say "Use Accounts to find your saved logins."',
        narrow ? 'navigate "/vault/list"' : 'navigate "/vault"',
        narrow
          ? 'wait route "/vault/list" timeout=15000'
          : 'wait route "/vault" timeout=15000',
        ...(narrow ? openFilters("vault.filter.logins") : []),
        narrow
          ? 'focus "vault.filter.logins" "Select Accounts. If the menu closes, open the filter again." side=right'
          : 'focus "vault.filter.logins" "Select Accounts to show only accounts." side=right',
        'wait target "vault.filter.logins" event=activate timeout=30000',
        'success "Search within Accounts to find a specific account."',
        "end",
      ].join("\n");
    },
  },
  {
    id: "vault.item.favorite",
    title: "Favorite an item",
    routes: [],
    libraryOnly: true,
    requires: NEEDS_ITEM,
    get guide() {
      const narrow = narrowFilters();
      return [
        "guide/1",
        'goal "vault.item.favorite"',
        'say "Mark items as favorites to find them under the Favorites filter."',
        'navigate "/vault/item"',
        'wait route "/vault/item" timeout=15000',
        isTouchGuide()
          ? 'focus "item.favorite" "Select the star to add or remove this item from Favorites." side=bottom'
          : 'focus "item.favorite" "Select the star to add or remove this item from Favorites. Press . with a row selected to do the same." side=bottom',
        'wait target "item.favorite" event=activate timeout=60000',
        'navigate "/vault/list"',
        'wait route "/vault/list" timeout=15000',
        ...(narrow ? openFilters("vault.filter.favorites") : []),
        'focus "vault.filter.favorites" "Select Favorites to see your starred items." side=right',
        'wait target "vault.filter.favorites" event=activate timeout=30000',
        "end",
      ].join("\n");
    },
  },
  {
    id: "vault.item.edit",
    title: "Update a saved password or item",
    routes: [],
    libraryOnly: true,
    requires: ["vault.has-editable-item"],
    get guide() {
      return [
        "guide/1",
        'goal "vault.item.edit"',
        'say "Changing a password here only updates your saved copy. Change it on the website first."',
        'navigate "/vault/item"',
        'wait route "/vault/item" timeout=15000',
        'focus "item.edit" "Check that you have the right item, then select Edit." side=bottom',
        'wait target "item.edit" event=activate timeout=60000',
        'focus "item.editor.save" "Update your saved details and select Save item. If you keep a secret ending, leave it out here." side=top',
        'wait target "item.editor.save" event=activate timeout=60000',
        "end",
      ].join("\n");
    },
  },
  {
    id: "vault.item.copy",
    title: "Sign in with a saved password",
    routes: [],
    libraryOnly: true,
    requires: ["vault.has-copyable-account"],
    get guide() {
      return [
        "guide/1",
        'goal "vault.item.copy"',
        'say "Check that the website matches the saved account. Your device may keep a history of what you copy."',
        'navigate "/vault/item"',
        'wait route "/vault/item" timeout=15000',
        'focus "item.copy-username" "Copy the username. Paste it into the username field on the website." side=bottom',
        'wait target "item.copy-username" event=activate timeout=60000',
        'focus "item.copy-password" "Copy the password and paste it on the site. For “saved part only”, add your secret. If Copy rest appears, paste that part too." side=bottom',
        'wait target "item.copy-password" event=activate timeout=60000',
        'success "Sign in on the website. Complete any extra checks there yourself. Never share a verification code with an assistant."',
        "end",
      ].join("\n");
    },
  },
  {
    id: "vault.item.trash",
    title: "Move to Trash",
    routes: [],
    libraryOnly: true,
    requires: ["vault.has-items"],
    get guide() {
      const touch = isTouchGuide();
      return [
        "guide/1",
        'goal "vault.item.trash"',
        'say "Moving a login to Trash only removes the saved copy from your list. You can restore the login later."',
        'navigate "/vault/item"',
        'wait route "/vault/item" timeout=15000',
        touch
          ? 'focus "item.trash" "Select Move to trash, then select it again to confirm." side=bottom'
          : 'focus "item.trash" "Select Move to trash, then select it again to confirm. Press x in the list to trash the row under the cursor." side=bottom',
        'success "You can restore the item or delete it permanently from Trash."',
        "end",
      ].join("\n");
    },
  },
  {
    id: "vault.item.restore",
    title: "Restore or permanently delete an item",
    routes: [],
    libraryOnly: true,
    requires: ["vault.has-trash"],
    get guide() {
      const touch = isTouchGuide();
      return [
        "guide/1",
        'goal "vault.item.restore"',
        'say "Items in Trash can be restored or permanently deleted."',
        'navigate "/vault/trash"',
        'wait route "/vault/trash" timeout=15000',
        touch
          ? 'focus "trash.restore" "Select Restore to return the item to your vault." side=bottom'
          : 'focus "trash.restore" "Select Restore to return the item to your vault, or press r on a selected row." side=bottom',
        touch
          ? 'focus "trash.purge" "Select Delete permanently twice to erase the selected item for good." side=bottom'
          : 'focus "trash.purge" "Delete permanently erases the selected item for good. Select it twice to confirm, or press X twice on a selected row." side=bottom',
        'success "You can still restore anything left in Trash."',
        "end",
      ].join("\n");
    },
  },
  {
    id: "vaults.manage",
    title: "See the vaults on this device",
    routes: [],
    libraryOnly: true,
    guide: [
      "guide/1",
      'goal "vaults.manage"',
      'say "This device can hold several vaults. Settings → Vaults lists them and lets you create or delete a project vault."',
      'navigate "/settings/vaults"',
      'wait route "/settings/vaults" timeout=15000',
      'focus "vaults.list" "Select a vault to switch to it. You can delete a project vault after confirming, except the vault that is open." side=top',
      'success "Select the plus button to create a new vault."',
      "end",
    ].join("\n"),
  },
];
