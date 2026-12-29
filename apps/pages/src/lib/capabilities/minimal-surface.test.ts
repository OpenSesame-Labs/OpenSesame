/**
 * ADR 0153 — the minimal plan is vault, activity and settings, with Access
 * and browser-local IAM on by default (2026-10). Other optional sections stay
 * off until their capability flags are selected. The vault's approved item
 * kinds are the base secret and the file.
 */

import { capabilityFlagKey } from "@opensesame/app-core/lib/capabilities/openfeature.js";
import type { CapabilityId } from "@opensesame/capability-composition";
import { describe, expect, it } from "vitest";
import {
  profilePlan,
  profilePlanWithPwaDefaults,
  profileSelection,
} from "./__tests__/vault-profiles.js";

import { classify } from "./classification.js";

const SECTIONS = [
  "connectors.external",
  "access.authority",
  "identity.local-iam",
] as const satisfies readonly CapabilityId[];

const SECTION_FLAGS = [
  ...SECTIONS,
  "identity.siop",
  "identity.federation",
  "identity.ambient-sso",
  "vault.derived-records",
  "vault.passkey-records",
  "vault.certificate-records",
  "vault.environments",
  "storage.encrypted-search",
  "vault.security-checks",
] as const satisfies readonly CapabilityId[];

describe("minimal surface", () => {
  it("approves vault, activity and settings with no optional in the profile", () => {
    const plan = profilePlan("minimal-local");
    for (const id of ["vault.passwords", "activity.log", "settings.core"]) {
      expect(plan.capabilities[id]?.approved, id).toBe(true);
    }
    expect(plan.approvedModules).toContain("activity.log/runtime");
    expect(plan.approvedItemKinds).toEqual(["file", "secret"]);
    for (const id of [
      ...SECTION_FLAGS,
      "support.local-ai",
      "support.remote-ai",
      "agents.webmcp",
    ]) {
      expect(plan.capabilities[id]?.approved, id).toBe(false);
      expect(plan.approvedModules, id).not.toContain(`${id}/runtime`);
      expect(capabilityFlagKey(id)).toBe(`capability.${id}`);
    }
  });

  it("approves Access and browser-local IAM after personal-local PWA defaults", () => {
    const plan = profilePlanWithPwaDefaults("minimal-local");
    for (const id of ["access.authority", "identity.local-iam"] as const) {
      expect(plan.capabilities[id]?.approved, id).toBe(true);
      expect(plan.approvedModules, id).toContain(`${id}/runtime`);
    }
  });

  it("installs a section when its capability flag is selected", () => {
    const plan = profilePlan("minimal-local", {
      installation: {
        ...profileSelection("minimal-local"),
        selectedOptional: [...SECTION_FLAGS],
      },
    });
    for (const id of SECTION_FLAGS) {
      expect(plan.capabilities[id]?.approved, id).toBe(true);
      expect(plan.approvedModules, id).toContain(`${id}/runtime`);
    }
    expect(plan.approvedItemKinds).toContain("secret");
    expect(plan.approvedItemKinds).toContain("account");
    expect(plan.approvedItemKinds).toContain("passkey");
    expect(plan.approvedItemKinds).not.toContain("drop");
  });
});

describe("encrypted search across the capability profiles", () => {
  it("shares the sealed file primitives but keeps search and its stores optional", () => {
    const storage = (file: string) =>
      classify(`src/lib/encrypted-db/${file}.ts`);
    for (const file of ["idb", "keys"]) {
      expect(storage(file)).toMatchObject({
        classification: "shared",
        capability: null,
      });
    }
    for (const file of [
      "layers",
      "entries",
      "install",
      "history-store",
      "db",
    ]) {
      expect(storage(file)).toMatchObject({
        classification: "optional",
        capability: "storage.encrypted-search",
      });
    }
  });

  it("minimal-local proves encrypted search absent: no module, and the stores stay device-sealed", () => {
    const plan = profilePlan("minimal-local");
    const id = "storage.encrypted-search";
    expect(plan.capabilities[id]?.tier).toBe("optional");
    expect(plan.capabilities[id]?.approved).toBe(false);
    expect(plan.approvedModules).not.toContain(`${id}/runtime`);
    // It owns no operation: it routes two core stores and draws no surface.
    expect(plan.capabilities[id]?.dependencyOf ?? []).toEqual([]);
    const rich = profilePlan("rich-explicit");
    expect(rich.approvedModules).toContain(`${id}/runtime`);
  });
});

const ID = "sharing.trusted-contacts";
const OPERATIONS = [
  "quorum.circle.manage",
  "quorum.share.ask",
  "quorum.guardian.hold",
  "quorum.request.approve",
  "quorum.recover",
];

describe("trusted contacts across the capability profiles", () => {
  it("minimal-local proves trusted contacts absent: no module, no operation", () => {
    const plan = profilePlan("minimal-local");
    expect(plan.capabilities[ID]?.tier).toBe("optional");
    expect(plan.capabilities[ID]?.approved).toBe(false);
    expect(plan.approvedModules).not.toContain(`${ID}/runtime`);
    for (const operation of OPERATIONS)
      expect(plan.approvedOperations).not.toContain(operation);
  });

  it("rich-explicit, which selects it with consent, resolves its module and every operation", () => {
    const rich = profilePlan("rich-explicit");
    expect(rich.capabilities[ID]?.approved).toBe(true);
    expect(rich.approvedModules).toContain(`${ID}/runtime`);
    for (const operation of OPERATIONS)
      expect(rich.approvedOperations).toContain(operation);
  });
});
