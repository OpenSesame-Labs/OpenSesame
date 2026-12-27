import { FEATURES } from "@opensesame/app-core/lib/capabilities/features.js";
import { INTEGRATIONS } from "@opensesame/app-core/lib/capabilities/integrations.js";
import { settingsPath } from "@opensesame/app-core/lib/crumbs.js";
import {
  SETTINGS_CONFIG_FILE,
  settingsConfigRoute,
} from "@opensesame/app-core/sections/settings/settings-files.js";
import {
  type SettingsTab,
  settingsTabsSnapshot,
} from "@opensesame/app-core/sections/settings-section-nav-model.js";
import { type PageTreeSource, pageTabTree } from "../../lib/page-to-tree.js";

/** Live lists a Settings tab may mirror (Vaults on this device). */
export type SettingsRailSnapshot = {
  vaults?: readonly { id: string; label: string }[];
  /** List each directory's `config.yaml` (the rail's "show hidden items"). */
  showHidden?: boolean;
  /** The rail's current path: a hidden file is drawn while you stand in it. */
  current?: string;
  /** General › Install draws (InstallPanel's own rule); unlisted when not. */
  install?: boolean;
  /**
   * Features › Guests draws (GuestSection's rule: the operator's switch,
   * never shown to a guest); unlisted when not. Defaults to listed.
   */
  guests?: boolean;
  /**
   * Features › Instance policy draws (the operator's section,
   * `useDeviceOperator`); unlisted when not. Defaults to unlisted.
   */
  instancePolicy?: boolean;
  /**
   * The panels capabilities contribute to core tabs (`settings-panel`), as
   * `SettingsSection` draws them: a tab lists exactly the active ones.
   */
  contributed?: readonly ContributedPanel[];
  /** Security › Duress draws (the owner of an open vault; never a guest or a decoy). */
  duress?: boolean;
  /** Security › Deadman switch draws (the owner of an open vault). */
  deadman?: boolean;
  /** Security › Recovery draws (recovery codes were made). */
  recovery?: boolean;
  /** Security › Your account draws (an Identity session is held). */
  account?: boolean;
  /**
   * Features sections that draw nothing on this device (no switch a person
   * can use): unlisted, as the page leaves them out.
   */
  emptyFeatures?: readonly string[];
  /**
   * Integrations sections that draw nothing on this device (no connector
   * with anything to do): unlisted, as the page leaves them out.
   */
  emptyIntegrations?: readonly string[];
};

export type ContributedPanel = Readonly<{
  id: string;
  label: string;
  category: string;
  order: number;
}>;

function panel(category: string, id: string, label: string): PageTreeSource {
  return {
    id,
    label,
    href: settingsPath(category, id),
    explain: settingsExplain(id),
    keepEmpty: true,
  };
}

/**
 * Sections on Settings → Features, in document order: Guests, every feature
 * section, then the operator's Instance policy. Providers are configured on
 * Integrations. There is no Endpoints panel — Host/Identity/daemon are not
 * Pages backends (ADR 0090; Tyler 2026-10-08).
 */
export function featuresSettingsSections(
  guests = true,
  instancePolicy = false,
  emptyFeatures: readonly string[] = [],
): PageTreeSource[] {
  return [
    ...(guests ? [panel("features", "feature-guests", "Guests")] : []),
    ...FEATURES.filter((feature) => !emptyFeatures.includes(feature.id)).map(
      (feature) => panel("features", `feature-${feature.id}`, feature.title),
    ),
    ...(instancePolicy
      ? [panel("features", "instance-policy", "Instance policy")]
      : []),
  ];
}

/**
 * Sections on Settings → Integrations, in document order: every feature's
 * third-party services that draw on this device (ADR 0189).
 */
export function integrationsSettingsSections(
  emptyIntegrations: readonly string[] = [],
): PageTreeSource[] {
  return INTEGRATIONS.filter(
    (integration) => !emptyIntegrations.includes(integration.id),
  ).map((integration) =>
    panel("integrations", `integration-${integration.id}`, integration.title),
  );
}

/** A category's contributed panels, in the order `SettingsSection` draws them. */
function contributedTo(
  category: string,
  snapshot: SettingsRailSnapshot,
): PageTreeSource[] {
  return (snapshot.contributed ?? [])
    .filter((entry) => entry.category === category)
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
    .map((entry) => panel(category, entry.id, entry.label));
}

type SectionBuilder = (
  snapshot: SettingsRailSnapshot,
  contributed: PageTreeSource[],
) => PageTreeSource[];

/** Each core tab's panels, in the order the page draws them. */
const SECTION_BUILDERS = {
  general: (snapshot, contributed) => [
    ...(snapshot.install
      ? [panel("general", "settings-install", "Install")]
      : []),
    panel("general", "settings-appearance", "Appearance"),
    panel("general", "settings-locking", "Locking"),
    ...contributed,
  ],
  keybindings: (_snapshot, contributed) => [
    panel("keybindings", "settings-keymap", "Keymap"),
    panel("keybindings", "settings-gestures", "Gestures"),
    panel("keybindings", "settings-macros", "Macros"),
    ...contributed,
  ],
  // SecurityPanels' order: a capability's panels take the slot after the
  // unlock methods and the account's own factors.
  security: (snapshot, contributed) => [
    panel("security", "vault-key-protection", "Vault key protection"),
    panel("security", "unlock-methods", "Unlock methods"),
    panel("security", "second-step", "Second step"),
    ...(snapshot.recovery ? [panel("security", "recovery", "Recovery")] : []),
    ...(snapshot.account
      ? [panel("security", "account-factors", "Your account")]
      : []),
    ...contributed,
    ...(snapshot.duress || snapshot.deadman
      ? [
          ...(snapshot.duress
            ? [panel("security", "duress-profiles", "Duress")]
            : []),
          ...(snapshot.deadman
            ? [panel("security", "deadman-switch", "Deadman switch")]
            : []),
          ...(snapshot.duress ? [panel("security", "travel", "Travel")] : []),
        ]
      : []),
  ],
  vaults: (snapshot, contributed) => [
    ...(snapshot.vaults ?? []).map((vault) => ({
      id: vault.id,
      label: vault.label,
      href: settingsPath("vaults"),
      keepEmpty: true,
    })),
    ...contributed,
  ],
  "item-types": (_snapshot, contributed) => [
    panel("item-types", "item-types", "Item types"),
    ...contributed,
  ],
  features: (snapshot, contributed) => [
    ...contributed,
    ...featuresSettingsSections(
      snapshot.guests ?? true,
      snapshot.instancePolicy ?? false,
      snapshot.emptyFeatures ?? [],
    ),
  ],
  integrations: (snapshot, contributed) => [
    ...contributed,
    ...integrationsSettingsSections(snapshot.emptyIntegrations ?? []),
  ],
  danger: (_snapshot, contributed) => [
    ...contributed,
    panel("danger", "settings-delete-vault", "Delete this vault"),
    panel("danger", "settings-trash", "Trash"),
  ],
} satisfies Record<string, SectionBuilder>;

const BUILDER_BY_TAB: ReadonlyMap<string, SectionBuilder> = new Map(
  Object.entries(SECTION_BUILDERS),
);

function sectionsFor(
  tab: SettingsTab,
  snapshot: SettingsRailSnapshot,
): PageTreeSource[] {
  const contributed = contributedTo(tab.id, snapshot);
  const build = BUILDER_BY_TAB.get(tab.id);
  if (build) return build(snapshot, contributed);
  // A contributed tab: the panels its module says it always draws.
  return [
    ...(tab.panels ?? []).map((entry) => panel(tab.id, entry.id, entry.label)),
    ...contributed,
  ];
}

/**
 * Settings page: each tab is a subtree of the panels/headings that tab shows.
 * The rail must not keep a second hardcoded hierarchy. Every tab lists its
 * panels, so every tab is the same kind of row: one left with nothing under
 * it drew without a caret, one indent left of its siblings.
 */
export function settingsPageSources(
  snapshot: SettingsRailSnapshot = {},
): PageTreeSource[] {
  return settingsTabsSnapshot().map((tab) => ({
    id: tab.id,
    label: tab.label,
    href: settingsPath(tab.id),
    explain: settingsExplain(tab.id),
    keepEmpty: true,
    config: settingsConfigRoute(tab.id),
    sections: sectionsFor(tab, snapshot),
    items:
      snapshot.showHidden || snapshot.current === settingsConfigRoute(tab.id)
        ? [
            {
              id: `${tab.id}-config`,
              label: SETTINGS_CONFIG_FILE,
              href: settingsConfigRoute(tab.id),
              hidden: true,
              first: true,
              kind: "file",
              explain: SETTINGS_CONFIG_EXPLAIN,
            },
          ]
        : undefined,
  }));
}

export function settingsPageTree(snapshot: SettingsRailSnapshot = {}) {
  return pageTabTree(settingsPageSources(snapshot));
}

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
