/**
 * The tutorial library: every walkthrough the product has, grouped the way a
 * person goes looking for one.
 *
 * A goal is authored once (`goals.ts`) and offered in two places — beside the
 * written answer it belongs to, and here, as a replayable lesson. The groups
 * are authored too: a person looking for "how do I back this up" does not
 * know which capability owns it, so the library is organised by what they
 * want to do, and `areas.test.ts` proves every live goal has exactly one home.
 */

import type { GuideGoalId } from "@opensesame/guide-lang";
import { FIRST_VAULT_SHELL_GUIDE } from "./first-vault-guide.js";
import { type GuideGoalDescriptor, mergedGuideGoals } from "./goals.js";
import {
  GUIDE_OVERLAY_ROUTES,
  type GuideRouteId,
  guideRouteWithin,
} from "./routes.js";
import { isKnownGuideTarget } from "./targets.js";

export type TutorialArea = {
  readonly id: string;
  readonly title: string;
  readonly goals: readonly GuideGoalId[];
};

export const TUTORIAL_AREAS: readonly TutorialArea[] = [
  {
    id: "gates",
    title: "Setup and sign-in",
    goals: [
      "gate.front-door",
      "gate.guest",
      "gate.join",
      "gate.sign-in",
      "gate.unlock",
      "gate.unlock.passkey",
      "gate.unlock.account",
      "gate.setup.choose",
      "gate.setup",
      "gate.setup.ways",
      "gate.setup.connectors",
      "gate.setup.keep",
      "gate.broker.consent",
      "gate.federation.return",
    ],
  },
  {
    id: "start",
    title: "Getting started",
    goals: ["client.support", "client.command-bar", "app.install"],
  },
  {
    id: "around",
    title: "Navigation",
    goals: [
      "shell.sections",
      "shell.sections.phone",
      "shell.sections.access",
      "shell.sections.activity",
      "shell.sections.connections",
      "shell.sections.identity",
      "shell.sections.wallet",
      "shell.statusline",
      "shell.more",
    ],
  },
  {
    id: "settings",
    title: "Settings",
    goals: [
      "settings.general.review",
      "settings.auto-lock.set",
      "settings.keybindings.review",
      "settings.features.review",
      "settings.integrations.review",
      "settings.vaults.review",
      "settings.danger.review",
      "vault.recovery.view",
      "settings.trusted-contacts.circle",
      "settings.trusted-contacts.owner",
    ],
  },
  {
    id: "vault",
    title: "Your vault",
    goals: [
      "vault.item.first",
      "vault.item.create",
      "vault.item.find",
      "vault.item.accounts",
      "vault.item.favorite",
      "vault.item.edit",
      "vault.item.copy",
      "vault.item.trash",
      "vault.item.restore",
      "vault.item.share",
      "settings.live.host",
      "vault.health.review",
      "vault.item-types.install",
      "vault.environments",
      "vault.import",
      "vault.export",
      "vaults.switch",
      "vaults.manage",
      "vault.lock",
      "host.health.check",
      "feature.item-types",
      "feature.environments",
      "feature.security-checks",
    ],
  },
  {
    id: "keyboard",
    title: "Keyboard shortcuts",
    goals: ["vault.keys.move", "vault.keys.bar", "vault.keys.macros"],
  },
  {
    id: "security",
    title: "Keys and unlocking",
    goals: [
      "settings.security.review",
      "vault.second-step.code",
      "vault.recovery-codes",
      "vaults.duress-code",
      "vaults.travel",
      "identity.account-factors",
      "integration.encryption",
    ],
  },
  {
    id: "storage",
    title: "Backup, sync and storage",
    goals: [
      "settings.backup",
      "connection.github.setup",
      "settings.tailnet-sync",
      "integration.networking",
      "feature.encrypted-search",
      "integration.cloud-secret-storage",
      "integration.password-managers",
    ],
  },
  {
    id: "connections",
    title: "Connections",
    goals: [
      "connection.create",
      "connection.repair",
      "connection.review",
      "connection.revoke",
      "connection.attention",
      "browser.pair",
      "browser.authenticate",
      "feature.connections",
      "integration.services",
    ],
  },
  {
    id: "access",
    title: "Access",
    goals: [
      "access.grant",
      "access.review",
      "access.connectors",
      "access.relay",
      "access.requests.hosted",
      "access.sessions.review",
      "agent.control",
      "agent.observe",
      "authority.portal.templates.manage",
      "authority.portal.templates.read",
      "identity.local.access.manage",
      "identity.local.policy.manage",
      "identity.local.requests.manage",
      "feature.access",
    ],
  },
  {
    id: "identity",
    title: "Identity",
    goals: [
      "identity.sign-in",
      "identity.sign-out",
      "identity.switch-account",
      "identity.account.add",
      "identity.agents.manage",
      "identity.applications.manage",
      "identity.organizations.review",
      "identity.users.manage",
      "identity.approval.review",
      "identity.claim.accept",
      "identity.device.approve",
      "identity.drop.open",
      "identity.interaction.approve",
      "identity.local.agent.keys.manage",
      "identity.local.application.authorize",
      "identity.local.directory.manage",
      "identity.local.organizations.member",
      "identity.local.passkeys.manage",
      "identity.local.siop.authorize",
      "identity.tailnet.devices.manage",
      "feature.identity",
      "integration.identity",
      "feature.directory",
    ],
  },
  {
    id: "extras",
    title: "Additional features",
    goals: [
      "settings.model-provider",
      "integration.ai",
      "settings.notifications",
      "feature.notifications",
      "settings.local-notifications",
      "settings.surrogate-credentials",
      "settings.browser-autofill",
      "feature.password-reset",
      "integration.password-reset",
      "feature.sharing",
      "feature.payments",
      "feature.ai",
      "integration.payments",
      "feature.certificates",
      "integration.certificates",
      "feature.telemetry",
    ],
  },
];

/** The directives a person counts as steps: what a tour presents. */
const PRESENTING = /^(say|focus|hint|annotate|success)\s/;

/**
 * How many steps a walkthrough has, read off its source without parsing it.
 * The parser and the runtime own the real plan; this is only the number on a
 * list row, which has to be there before the guide engine has loaded.
 */
export function tutorialStepCount(guide: string): number {
  const presenting = guide
    .split("\n")
    .filter((line) => PRESENTING.test(line.trim())).length;
  // A closing `success` is the card after the last step, not a step itself.
  const closes = /^success\s/m.test(
    guide
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => PRESENTING.test(line))
      .at(-1) ?? "",
  );
  return Math.max(0, presenting - (closes ? 1 : 0));
}

/** The first-vault walkthrough continues after its initial setup guide. */
export function tutorialSteps(goal: GuideGoalDescriptor): number {
  return (
    tutorialStepCount(goal.guide) +
    (goal.id === "gate.front-door"
      ? tutorialStepCount(FIRST_VAULT_SHELL_GUIDE)
      : 0)
  );
}

export type Tutorial = {
  readonly goal: GuideGoalDescriptor;
  readonly steps: number;
};

export type TutorialGroup = {
  readonly id: string;
  readonly title: string;
  readonly tutorials: readonly Tutorial[];
};

/**
 * Whether a walkthrough can be started from `route`.
 *
 * Tours navigate where they are going, so from the shell they start from
 * anywhere, except a goal that names only gates — screens a guide may wait on
 * and never navigate to, so a tour for one cannot be walked from another
 * screen. A gate is the opposite: it cannot navigate anywhere, so it offers
 * exactly the tutorials written for it and none of the shell's, whose
 * controls it does not draw (ADR 0166, amending ADR 0163 §4).
 */
export function tutorialStartsFrom(
  goal: GuideGoalDescriptor,
  route: GuideRouteId,
): boolean {
  if (goal.currentRouteOnly) {
    return goal.routes.some((scope) => guideRouteWithin(route, scope));
  }
  if (GUIDE_OVERLAY_ROUTES.has(route)) {
    return goal.routes.some((scope) => guideRouteWithin(route, scope));
  }
  if (goal.routes.length === 0) return true;
  return goal.routes.some(
    (scope) =>
      guideRouteWithin(route, scope) || !GUIDE_OVERLAY_ROUTES.has(scope),
  );
}

/**
 * The sections of Settings › Features and Settings › Integrations a
 * walkthrough points at, by their full target ids: `feature.<id>` for a
 * switch's section, `integration.<id>` for a third party's.
 */
export function goalSections(guide: string): readonly string[] {
  return [
    ...guide.matchAll(/^focus\s+"((?:feature|integration)\.[a-z-]+)"/gm),
  ].flatMap((match) => (match[1] === undefined ? [] : [match[1]]));
}

/** The engine refuses a guide naming a control this plan never registers. */
const namesKnownTargets = (guide: string): boolean =>
  [...guide.matchAll(/^(?:focus|wait target)\s+"([^"]+)"/gm)].every((found) =>
    isKnownGuideTarget(found[1] ?? ""),
  );

export type LibraryOptions = {
  /**
   * Whether a section of Settings › Features or Settings › Integrations is
   * drawn in this build and plan, asked by its full target id
   * (`feature.<id>`, `integration.<id>`). A tutorial that points at a section
   * that is not there would point at nothing, so it is not offered; omitted,
   * every section counts as drawn.
   */
  readonly sectionDrawn?: (target: string) => boolean;
  /** Whether a state predicate holds now; omitted, every requirement is met. */
  readonly holds?: (predicate: string) => boolean;
  /**
   * Whether an optional capability is approved on the effective plan.
   * Omitted, every capability counts as installed, so a list that does not
   * know the plan still offers the tours the corpus names.
   */
  readonly installed?: (capability: string) => boolean;
};

/**
 * The one gate every list of walkthroughs shares: its controls are registered
 * and its sections drawn, what it requires holds, a capability is installed.
 */
export function goalOffered(
  goal: GuideGoalDescriptor,
  options: LibraryOptions = {},
): boolean {
  if (!namesKnownTargets(goal.guide)) return false;
  const drawn = options.sectionDrawn ?? (() => true);
  const holds = options.holds ?? (() => true);
  const installed = options.installed ?? (() => true);
  const capabilities = goal.capabilities ?? [];
  return (
    goalSections(goal.guide).every(drawn) &&
    (goal.requires ?? []).every(holds) &&
    (capabilities.length === 0 || capabilities.some(installed))
  );
}

/**
 * Every live walkthrough that can start from `route`, grouped. A goal no area
 * names still appears, under "More", so it is never unreachable.
 */
export function tutorialLibrary(
  route: GuideRouteId = "/vault",
  options: LibraryOptions = {},
): readonly TutorialGroup[] {
  const live = new Map(
    mergedGuideGoals()
      .filter((goal) => tutorialStartsFrom(goal, route))
      .filter((goal) => goalOffered(goal, options))
      .map((goal) => [goal.id, goal]),
  );
  const placed = new Set<string>();
  const groups: TutorialGroup[] = [];
  for (const area of TUTORIAL_AREAS) {
    const tutorials: Tutorial[] = [];
    for (const id of area.goals) {
      const goal = live.get(id);
      if (!goal) continue;
      placed.add(id);
      tutorials.push({ goal, steps: tutorialSteps(goal) });
    }
    if (tutorials.length > 0) {
      groups.push({ id: area.id, title: area.title, tutorials });
    }
  }
  const rest = [...live.values()].filter((goal) => !placed.has(goal.id));
  if (rest.length > 0) {
    groups.push({
      id: "more",
      title: "More",
      tutorials: rest.map((goal) => ({
        goal,
        steps: tutorialSteps(goal),
      })),
    });
  }
  return groups;
}
