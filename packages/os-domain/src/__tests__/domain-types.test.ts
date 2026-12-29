import { describe, expect, expectTypeOf, it } from "vitest";
import * as domain from "../index.js";
import { fixtures } from "./fixtures.js";

describe("NoopAbuseChallengeProvider", () => {
  it("always allows the action", async () => {
    const provider = new domain.NoopAbuseChallengeProvider();
    await expect(provider.challenge()).resolves.toEqual({ allowed: true });
  });
});

const provisionalId = fixtures.provisionalPrincipal().id;
const now = fixtures.now.getTime();
const project = Object.freeze(fixtures.personalProject());

describe("domain fixtures", () => {
  it("builds a verified principal distinct from a provisional one", () => {
    const verified = fixtures.verifiedPrincipal();
    expect(verified.state).toBe("active");
    expect(verified.assurance).toBe("verified");
    expect(verified.verifiedAt).toEqual(fixtures.now);
    expect(verified.id).not.toBe(provisionalId);
  });

  it("builds a temporary project with a TTL", () => {
    const temporary = fixtures.provisionalProject();
    expect(temporary).toMatchObject({
      kind: "temporary",
      state: "provisional",
    });
    expect(temporary.expiresAt?.getTime()).toBeGreaterThan(now);
  });

  it("builds a personal project with canonical bindings", () => {
    expect(project.kind).toBe("personal");
    expect(project.slug).toBe("personal");
    expect(project.ownerPrincipalId).toBe(fixtures.verifiedPrincipal().id);
  });

  it("builds a provisional session scoped to the provisional principal", () => {
    const session = fixtures.provisionalSession();
    expect(session.principalId).toBe(provisionalId);
    expect(session.allowedActions).toContain("project.create_temporary");
    expect(session.expiresAt.getTime()).toBeGreaterThan(now);
  });

  it("builds an agent owned by the provisional principal", () => {
    const agent = fixtures.agent();
    expect(agent.ownerPrincipalId).toBe(provisionalId);
    expect(agent.state).toBe("provisional");
  });

  it("builds an agent instance bound to its agent", () => {
    const instance = fixtures.agentInstance();
    expect(instance.agentId).toBe(fixtures.agent().id);
    expect(instance.publicKeyJkt).toBe("jkt_test_thumbprint");
  });
});

describe("personal project fixtures and frozen event names", () => {
  it("builds a personal project with tomb and vault bindings", () => {
    expect(project.slug).toBe(domain.PERSONAL_PROJECT_SLUG);
    expect(project.state).toBe("active");
    expect(project.sealedStoreTombName).toBe("personal");
    expect(project.pagesVaultFolderId).toBe("vault_folder_personal");
  });

  it("exposes SecretConfig and SyncTarget shapes without secret values", () => {
    const config: domain.SecretConfig = {
      id: "cfg_001",
      projectId: project.id,
      slug: "dev",
      displayName: "Development",
      environment: "development",
    };
    const target: domain.SyncTarget = {
      id: "sync_001",
      projectId: config.projectId,
      configId: config.id,
      connectionId: "conn_001",
      providerId: "vercel",
      operation: "env.set",
      status: "idle",
    };
    expect(config.environment).toBe("development");
    expect(target.status).toBe("idle");
    expect("value" in config).toBe(false);
    expect("value" in target).toBe(false);
  });

  it("freezes secrets-plane event type strings", () => {
    const events = [
      "project.personal.ensured",
      "secret.config.created",
      "secret.config.updated",
      "secret.config.deleted",
      "secret.value.changed",
      "secret.value.rolled_back",
      "sync.target.created",
      "sync.target.synced",
      "sync.target.failed",
      "credential.rotation.requested",
      "credential.rotation.succeeded",
      "credential.rotation.failed",
    ] as const;
    type EventName = (typeof events)[number];
    expectTypeOf<EventName>().toEqualTypeOf<domain.SecretsPlaneDomainEventType>();
    expect(new Set(events).size).toBe(events.length);
  });
});
