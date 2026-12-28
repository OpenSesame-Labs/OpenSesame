/**
 * Targets and the walkthrough `sharing.trusted-contacts` contributes
 * (ADR 0187): the Trusted contacts section of Settings › Security and its
 * Circles panel, live only while that capability is in the plan.
 *
 * The panels hold lists, and a list holds only what a person's own ceremonies
 * made; a target here names a panel or the category, never a circle, a contact
 * or a request (ADR 0088). The ceremonies' own keys append their targets and
 * steps beside these as their sheets land.
 */

import type { GuideGoalDescriptor } from "./goal-types.js";
import type { GuideRouteDescriptor } from "./routes.js";
import type { GuideTargetDescriptor } from "./targets.js";

export const TRUSTED_CONTACTS_ROUTES: readonly GuideRouteDescriptor[] = [
  {
    id: "/settings/security",
    title: "Settings — security: trusted contacts and circles",
  },
];

export const TRUSTED_CONTACTS_TARGETS: readonly GuideTargetDescriptor[] = [
  {
    id: "settings.trusted-contacts",
    description:
      "Manage who can approve an unlock on this device using their own passkeys.",
    role: "navigation",
    routes: ["/settings"],
    capabilityId: "quorum.circle.manage",
  },
  {
    id: "settings.trusted-contacts-circles",
    description:
      "See the people in your circle and how many must approve an unlock.",
    role: "surface",
    routes: ["/settings"],
    capabilityId: "quorum.circle.manage",
  },
  {
    id: "circle.new",
    description:
      "Start or edit your circle, enroll passkeys and choose how many people must approve.",
    role: "action",
    routes: ["/settings"],
    capabilityId: "quorum.circle.manage",
  },
];

export const TRUSTED_CONTACTS_GOALS: readonly GuideGoalDescriptor[] = [
  {
    id: "settings.trusted-contacts.circle",
    title: "Start a circle of trusted contacts",
    routes: ["/settings"],
    libraryOnly: true,
    guide: [
      "guide/1",
      'goal "settings.trusted-contacts.circle"',
      'navigate "/settings/security"',
      'wait route "/settings/security" timeout=15000',
      'focus "settings.trusted-contacts" "A circle adds a step to unlocking your vault. After you sign in, the people you choose approve on this device with their own passkeys." side=bottom',
      'focus "settings.trusted-contacts-circles" "Choose people who can be here when you need to unlock. If you require two approvals, the vault stays locked until two people approve." side=top',
      "end",
    ].join("\n"),
  },
  {
    id: "settings.trusted-contacts.owner",
    title: "Choose who approves a vault unlock",
    routes: ["/settings"],
    libraryOnly: true,
    guide: [
      "guide/1",
      'goal "settings.trusted-contacts.owner"',
      'say "Have each person ready to use their own passkey on this device."',
      'navigate "/settings/security"',
      'wait route "/settings/security" timeout=15000',
      'focus "settings.trusted-contacts-circles" "Add anyone missing from People in your local directory. Return here to choose them for your circle." side=top',
      'focus "circle.new" "Start or edit your circle here. Ask each person to enroll a passkey if needed, then select the people you trust." side=bottom',
      'wait target "circle.new" event=activate timeout=60000',
      'success "Before saving, check Required approvals. You will need that many people present to unlock your vault."',
      "end",
    ].join("\n"),
  },
];
