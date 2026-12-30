import { sessionGuide } from "./session-guide.js";
/**
 * Named goals, authored help, and the deterministic guides that run when no
 * model is available at all.
 *
 * The knowledge is here, in typed data, rather than only inside a prompt. That
 * is deliberate: a browser with no on-device model and no configured endpoint
 * still gets contextual help, search, and real walkthroughs — AI makes this
 * graph conversational, it is not the place the knowledge is stored.
 */

import type { GuideGoalId } from "@opensesame/guide-lang";
import type { SupportGoalDescription } from "@opensesame/support-agent";
import { contributionsSnapshot } from "../../lib/contributions.js";
import { ACCESS_HELP } from "./access-goals.js";
import { AUTHORITY_HELP } from "./authority-help.js";
import { CONNECTIONS_HELP } from "./connections-goals.js";
import { ENVIRONMENTS_GOAL } from "./environments-goal.js";
import { FEATURE_GOALS } from "./feature-goals.js";
import type { GuideGoalDescriptor, HelpTopic } from "./goal-types.js";
import { HEALTH_REVIEW_GOAL } from "./health-goal.js";
import { IDENTITY_HELP } from "./identity-goals.js";
import { INTEGRATION_GOALS } from "./integration-goals.js";
import { ITEM_REFERENCE_HELP } from "./item-reference-help.js";
import { type GuideRouteId, scopeApplies } from "./routes.js";
import { SETUP_GOALS, SETUP_HELP, SHELL_GOALS } from "./setup-goals.js";
import { SHELL_HELP } from "./shell-goals.js";
import { isKnownGuidePredicate, readGuidePredicate } from "./state.js";
import {
  CREATE_ITEM_GOAL,
  EXISTING_PASSWORD_GOAL,
  FIRST_ITEM_GOAL,
  PASSWORD_OPTIONS_GOAL,
} from "./vault-create-goals.js";

export { CAPABILITY_TUTORIALS } from "./capability-tutorials.js";
export { FEATURE_TUTORIALS } from "./feature-goals.js";
export type { GuideGoalDescriptor, HelpTopic } from "./goal-types.js";
export { INTEGRATION_TUTORIALS } from "./integration-goals.js";

/**
 * The goals the core shell always offers. A goal that walks an optional
 * section belongs to that capability (`connections-goals.ts`,
 * `access-goals.ts`, `authority-help.ts`, `identity-goals.ts`) and arrives as
 * a `tutorial-goal` contribution while the capability is in the plan.
 */
export const CORE_GUIDE_GOALS: readonly GuideGoalDescriptor[] = [
  {
    id: "vault.lock",
    title: "Lock the vault",
    routes: [],
    guide: [
      "guide/1",
      'goal "vault.lock"',
      'say "Lock your vault when you step away so nobody else can see your passwords."',
      'focus "shell.lock" "Select Lock before leaving your device." side=top',
      'wait target "shell.lock" event=activate timeout=30000',
      'success "Locked. Unlock your vault to see your passwords again."',
      "end",
    ].join("\n"),
  },
  {
    id: "vaults.switch",
    title: "Switch to another vault on this device",
    routes: [],
    get guide() {
      return sessionGuide([
        "guide/1",
        'goal "vaults.switch"',
        'say "This device can hold personal, project and guest vaults. Switching locks the current vault unless the other vault shares its key."',
        'focus "prompt.tomb" "Select the vault name to see the vaults on this device." side=bottom',
        'wait target "prompt.tomb" event=activate timeout=30000',
        'say "Choose the vault you want. Unlock it if asked."',
        "end",
      ]);
    },
  },
  {
    id: "host.health.check",
    title: "Check for weak or reused passwords",
    routes: [],
    guide: [
      "guide/1",
      'goal "host.health.check"',
      'say "Password health lists weak, reused and aging passwords."',
      'navigate "/vault/health"',
      'wait route "/vault/health" timeout=15000',
      'focus "vault.health.summary" "See how many passwords were reviewed and how many are weak, reused or aging." side=bottom',
      'success "Change a weak or reused password on the website first. Then update the saved password in your vault."',
      "end",
    ].join("\n"),
  },
  FIRST_ITEM_GOAL,
  PASSWORD_OPTIONS_GOAL,
  CREATE_ITEM_GOAL,
  EXISTING_PASSWORD_GOAL,
  HEALTH_REVIEW_GOAL,
  ENVIRONMENTS_GOAL,
  {
    id: "settings.security.review",
    title: "Security settings",
    routes: [],
    guide: [
      "guide/1",
      'goal "settings.security.review"',
      'say "You can add another way to open your vault here."',
      'navigate "/settings/security"',
      'wait route "/settings/security" timeout=15000',
      'focus "settings.second-step" "Manage your authenticator app here. Verify a code when you add it." side=top',
      'focus "settings.vault-key-protection" "Select Add to choose a backup way to unlock your vault, such as a recovery key." side=top',
      'wait target "settings.vault-key-protection" event=activate timeout=60000',
      'success "Keep any recovery key somewhere safe outside this vault."',
      "end",
    ].join("\n"),
  },
  ...SETUP_GOALS,
  {
    id: "vault.recovery-codes",
    title: "Save the recovery codes",
    routes: [],
    requires: ["vault.recovery-made"],
    guide: [
      "guide/1",
      'goal "vault.recovery-codes"',
      'say "Each recovery code can replace your second step once. The codes are shown when you first enable a second step; save them somewhere separate from your phone."',
      'wait state "vault.unlocked" is=true timeout=60000',
      'navigate "/settings/security"',
      'wait route "/settings/security" timeout=15000',
      'focus "settings.recovery" "Select View recovery codes to see unused codes or create a new set." side=bottom',
      'wait target "settings.recovery" event=activate timeout=60000',
      "end",
    ].join("\n"),
  },
  {
    id: "vault.item-types.install",
    title: "Install a vault item type",
    routes: [],
    capabilities: [
      "vault.derived-records",
      "vault.passkey-records",
      "vault.certificate-records",
    ],
    guide: [
      "guide/1",
      'goal "vault.item-types.install"',
      'wait state "vault.unlocked" is=true timeout=60000',
      'navigate "/settings"',
      'wait route "/settings" timeout=15000',
      'focus "nav.settings.item-types" "Open Item types to choose what you can save." side=right',
      'wait target "nav.settings.item-types" event=activate timeout=60000',
      'navigate "/settings/item-types"',
      'wait route "/settings/item-types" timeout=15000',
      'focus "settings.item-types" "For website passwords, turn on Account if you see it. You can leave the other types alone." side=top',
      'wait target "settings.account-ready" event=ready timeout=60000',
      "end",
    ].join("\n"),
  },
  {
    id: "vault.export",
    title: "Save a vault backup",
    routes: [],
    guide: [
      "guide/1",
      'goal "vault.export"',
      'say "A backup is a protected copy of your vault. Keep it somewhere you can reach if you lose this device."',
      'navigate "/vault/list"',
      'wait route "/vault/list" timeout=15000',
      'focus "vault.export" "Select Export vault, beside the vault name. Choose where to save the file." side=bottom',
      'wait target "vault.export" event=activate timeout=60000',
      "end",
    ].join("\n"),
  },
  {
    id: "app.install",
    title: "Find installation instructions and status",
    routes: ["/settings"],
    requires: ["install.offered"],
    guide: [
      "guide/1",
      'goal "app.install"',
      'wait state "vault.unlocked" is=true timeout=60000',
      'navigate "/settings"',
      'wait route "/settings" timeout=15000',
      'focus "settings.install" "This panel shows whether OpenSesame is installed or how to add it using your browser." side=bottom',
      'wait target "settings.install" event=appear timeout=60000',
      "end",
    ].join("\n"),
  },
  {
    id: "client.support",
    title: "Ask in-product support",
    routes: [],
    guide: [
      "guide/1",
      'goal "client.support"',
      'say "Use Ask for help with this screen. Open Tutorials to browse or replay walkthroughs."',
      'focus "shell.support" "Select Help to ask a question or browse tutorials." side=right',
      'wait target "shell.support" event=activate timeout=30000',
      'success "Ask a question, or choose a tutorial from the list."',
      "end",
    ].join("\n"),
  },
  ...SHELL_GOALS,
  ...FEATURE_GOALS,
  ...INTEGRATION_GOALS,
];

/** Authored help whose walkthrough is a core goal. */
export const CORE_HELP_TOPICS: readonly HelpTopic[] = [
  {
    id: "help.lock",
    title: "Where do I lock the vault?",
    answer:
      "Select Lock beside your profile. On a phone, look at the top of the screen. To lock automatically, open Settings → General.",
    routes: [],
    goal: "vault.lock",
    keywords: [
      "lock",
      "locking",
      "logout",
      "log out",
      "sign out",
      "leave",
      "away",
      "idle",
      "auto-lock",
    ],
  },
  {
    id: "help.health",
    title: "How do I check my passwords?",
    answer:
      "Open Password health in Vault to review weak, reused and aging passwords.",
    routes: [],
    goal: "host.health.check",
    keywords: [
      "health",
      "healthy",
      "status",
      "reachable",
      "online",
      "down",
      "connectivity",
      "plane",
      "statusline",
      "working",
    ],
  },
  {
    id: "help.vault.item.create",
    title: "How do I add an account or a secret?",
    answer:
      "Open Vault, choose the item type and select New item (+). For an account, enter your username. The account name and website are optional. Replace the suggested password if you already have one. Select Save item.",
    routes: [],
    goal: "vault.item.create",
    keywords: [
      "login",
      "account",
      "secret",
      "password",
      "item",
      "entry",
      "credential",
      "new",
      "create",
      "store",
      "save",
      "api key",
      "note",
      "card",
    ],
  },
  {
    id: "help.vault.health.review",
    title: "Which of my passwords are weak or reused?",
    answer:
      "Open Password health in Vault to review weak, reused and aging passwords. The report runs on this device.",
    routes: [],
    goal: "vault.health.review",
    keywords: [
      "weak",
      "reused",
      "reuse",
      "old",
      "aging",
      "strength",
      "audit",
      "health",
      "report",
      "compromised",
      "score",
    ],
  },
  {
    id: "help.settings.security.review",
    title: "Where are the unlock settings?",
    answer:
      "Open Settings → Security. Select Change beside Password or add a passkey or PIN. While the vault is open, you don’t need your old password.",
    routes: [],
    goal: "settings.security.review",
    keywords: [
      "unlock",
      "master password",
      "passphrase",
      "pin",
      "passkey",
      "biometric",
      "security",
      "change password",
      "reset",
      "settings",
      "lock timer",
    ],
  },
  ...SETUP_HELP,
  ...SHELL_HELP,
  ...ITEM_REFERENCE_HELP,
];

/**
 * Authored help whose walkthrough is an optional capability's goal. A topic
 * is live exactly when its goal is: a help answer never names a screen the
 * plan does not have, and no second contribution kind is needed for it.
 */
export const OPTIONAL_HELP_TOPICS: readonly HelpTopic[] = [
  ...CONNECTIONS_HELP,
  ...ACCESS_HELP,
  ...AUTHORITY_HELP,
  ...IDENTITY_HELP,
];

let contributedGoals: readonly GuideGoalDescriptor[] | null = null;

/** The live goals: core plus contributed. A live binding; see `mergedGuideGoals`. */
export let GUIDE_GOALS: readonly GuideGoalDescriptor[] = CORE_GUIDE_GOALS;
/** The live help: core topics plus the optional ones whose goal is live. */
export let HELP_TOPICS: readonly HelpTopic[] = CORE_HELP_TOPICS;

export function mergedGuideGoals(): readonly GuideGoalDescriptor[] {
  const contributed = contributionsSnapshot("tutorial-goal");
  if (contributed === contributedGoals) return GUIDE_GOALS;
  contributedGoals = contributed;
  const seen = new Set(CORE_GUIDE_GOALS.map((goal) => goal.id));
  const extra: GuideGoalDescriptor[] = [];
  for (const goal of contributed) {
    if (seen.has(goal.id)) continue;
    seen.add(goal.id);
    extra.push(goal);
  }
  GUIDE_GOALS =
    extra.length === 0
      ? CORE_GUIDE_GOALS
      : Object.freeze([...CORE_GUIDE_GOALS, ...extra]);
  HELP_TOPICS =
    extra.length === 0
      ? CORE_HELP_TOPICS
      : Object.freeze([
          ...CORE_HELP_TOPICS,
          ...OPTIONAL_HELP_TOPICS.filter(
            (topic) => topic.goal !== null && seen.has(topic.goal),
          ),
        ]);
  return GUIDE_GOALS;
}

export function mergedHelpTopics(): readonly HelpTopic[] {
  mergedGuideGoals();
  return HELP_TOPICS;
}

/** A requirement holds only when its predicate is declared and true now. */
function guidePredicateHolds(id: string): boolean {
  return isKnownGuidePredicate(id) && readGuidePredicate(id);
}

export function describeGuideGoals(
  route: GuideRouteId,
): readonly SupportGoalDescription[] {
  return mergedGuideGoals()
    .filter((goal) => goal.libraryOnly !== true)
    .filter((goal) => (goal.requires ?? []).every(guidePredicateHolds))
    .filter((goal) => scopeApplies(goal.routes, route))
    .map((goal) => ({ id: goal.id, title: goal.title }));
}

export function guideGoalIds(): readonly GuideGoalId[] {
  return mergedGuideGoals().map((goal) => goal.id);
}

export function guideGoal(id: GuideGoalId): GuideGoalDescriptor | null {
  return mergedGuideGoals().find((goal) => goal.id === id) ?? null;
}

/** Authored topics relevant to where the person currently is. */
export function helpTopicsForRoute(route: GuideRouteId): readonly HelpTopic[] {
  return mergedHelpTopics().filter((topic) =>
    scopeApplies(topic.routes, route),
  );
}
