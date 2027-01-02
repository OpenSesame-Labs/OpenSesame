import { describe, expect, it } from "vitest";
import { serving } from "./json-client.test-support.js";

function refused(code: string, status: number) {
  const { client } = serving({ error: code }, status);
  const check = <T>(op: string, response: Promise<T>) =>
    expect(response).rejects.toThrow(`${op}_failed:${status}:${code}`);
  return { client, check };
}

describe("api-client tasks", () => {
  const task = {
    principal_id: "principal_01J",
    organization_id: "organization_01J",
    capabilities: [{ action: "repo.read", resource: "github" }],
  };

  it("lists, reads, starts and terminates task runs", async () => {
    const { client, calls, expectRoutes } = serving({
      task_run_id: "taskrun_01J",
      state_version: 1,
    });
    await client.listTasks();
    await client.getTask("taskrun/01J");
    await client.startTask({ ...task, ttl_seconds: 600 });
    await client.terminateTask("taskrun_01J", 3);
    await client.terminateTask("taskrun_01J");
    expectRoutes(
      "GET tasks",
      "GET tasks/taskrun%2F01J",
      "POST tasks",
      "POST tasks/taskrun_01J/terminate",
      "POST tasks/taskrun_01J/terminate",
    );
    expect(calls[3]?.body).toBe('{"expected_state_version":3}');
    expect(calls[4]?.body).toBe("{}");
    expect(calls[2]?.body).toContain('"ttl_seconds":600');
  });

  it("freezes and spends task intents by digest", async () => {
    const { client, calls, expectRoutes } = serving({
      intent_id: "intent_01J",
      intent_digest: "digest_01J",
    });
    await client.createTaskIntent({
      task_run_id: "taskrun_01J",
      expected_state_version: 1,
      operation: "repo.read",
      resource: "github",
      audience: "github.com",
      arguments: {},
      idempotency_key: "idem_01J",
    });
    await client.invokeTaskIntent("digest_01J");
    await client.recoverTaskIntentOpening({ nonce: "saved" }, "digest_01J");
    expectRoutes(
      "POST tasks/intents",
      "POST tasks/invoke",
      "POST tasks/intent-opening",
    );
    expect(calls[1]?.body).toBe('{"intent_digest":"digest_01J"}');
    expect(calls[2]?.body).toBe(
      '{"intent":{"nonce":"saved"},"intent_digest":"digest_01J"}',
    );
    expect(calls[0]?.body).toContain('"idempotency_key":"idem_01J"');
  });

  it("maps task refusals to op-coded errors", async () => {
    const { client, check } = refused("principal_mismatch", 403);
    await check("task_start", client.startTask(task));
    await check("task_intent_invoke", client.invokeTaskIntent("digest_01J"));
  });
});

describe("api-client receipts", () => {
  it("reads, verifies and lists keys", async () => {
    const { client, expectRoutes } = serving({ valid: true });
    await client.getReceipt("receipt/01J");
    await client.verifyReceipt("receipt_01J");
    await client.receiptKeys();
    expectRoutes(
      "GET receipts/receipt%2F01J",
      "POST receipts/receipt_01J/verify",
      "GET receipts/keys",
    );
  });

  it("maps missing receipts to op-coded errors", async () => {
    const { client, check } = refused("not_found", 404);
    await check("receipt", client.getReceipt("receipt_01J"));
  });
});

describe("api-client delegations", () => {
  it("lists, narrows and revokes delegations and offers", async () => {
    const { client, calls, expectRoutes } = serving({ delegations: [] });
    await client.listDelegations();
    await client.listOffers();
    await client.narrowDelegation("delegation_01J", {
      actions: ["repo.read"],
      expires_in_seconds: 60,
    });
    await client.revokeDelegation("delegation_01J");
    await client.revokeOffer("offer/01J");
    expectRoutes(
      "GET delegations",
      "GET delegations/offers",
      "POST delegations/delegation_01J/narrow",
      "DELETE delegations/delegation_01J",
      "DELETE delegations/offers/offer%2F01J",
    );
    expect(calls[2]?.body).toBe(
      '{"actions":["repo.read"],"expires_in_seconds":60}',
    );
  });

  it("surfaces widening refusals", async () => {
    const { client, check } = refused("widening_refused", 400);
    await check(
      "delegation_narrow",
      client.narrowDelegation("delegation_01J", { actions: ["*"] }),
    );
  });
});

describe("api-client relay", () => {
  it("reads the pending inbox and a single request", async () => {
    const { client, expectRoutes } = serving({ requests: [] });
    await client.listPendingRelayRequests();
    await client.getRelayRequest("relayreq/01J");
    expectRoutes(
      "GET relay/requests/pending",
      "GET relay/requests/relayreq%2F01J",
    );
  });

  it("maps relay refusals to op-coded errors", async () => {
    const { client, check } = refused("forbidden", 403);
    await check("relay_requests_pending", client.listPendingRelayRequests());
  });
});

describe("api-client certs", () => {
  it("lists issued certs, issues, and fetches the CA", async () => {
    const { client, calls, expectRoutes } = serving({ certs: [] });
    await client.listCerts();
    await client.issueCert({
      common_name: "dev.localhost",
      dns_names: ["dev.localhost"],
      ttl_hours: 24,
    });
    await client.certCa();
    expectRoutes("GET certs", "POST certs/issue", "GET certs/ca");
    expect(calls[1]?.body).toContain('"common_name":"dev.localhost"');
  });

  it("maps issue refusals to op-coded errors", async () => {
    const { client, check } = refused("issuer_unavailable", 503);
    await check("cert_issue", client.issueCert({ common_name: "x" }));
  });
});

describe("api-client rotations", () => {
  it("lists, enqueues, reads jobs and lists policies", async () => {
    const { client, calls, expectRoutes } = serving({ rotations: [] });
    await client.listRotations();
    await client.createRotation({
      connection_id: "connection_01J",
      execute_now: true,
    });
    await client.getRotation("rotation/01J");
    await client.rotationPolicies();
    expectRoutes(
      "GET rotations",
      "POST rotations",
      "GET rotations/rotation%2F01J",
      "GET rotation/policies",
    );
    expect(calls[1]?.body).toBe(
      '{"connection_id":"connection_01J","execute_now":true}',
    );
  });

  it("maps invalid rotation targets to op-coded errors", async () => {
    const { client, check } = refused("invalid_request", 400);
    await check("rotation_create", client.createRotation({}));
  });
});

describe("api-client changelog and backup", () => {
  it("reads the project changelog with and without a cursor", async () => {
    const { client, expectRoutes } = serving({ events: [] });
    await client.projectChangelog("project/01J");
    await client.projectChangelog("project_01J", { limit: 10, beforeSeq: 40 });
    expectRoutes(
      "GET projects/project%2F01J/changelog",
      "GET projects/project_01J/changelog?limit=10&before_seq=40",
    );
  });

  it("reads the backup target and maps refusals", async () => {
    const { client, expectRoutes } = serving({ configured: false });
    await client.getBackupTarget();
    expectRoutes("GET backup/target");

    const denied = refused("forbidden", 403);
    await denied.check("backup_target", denied.client.getBackupTarget());
    await denied.check(
      "project_changelog",
      denied.client.projectChangelog("project_01J"),
    );
  });
});
