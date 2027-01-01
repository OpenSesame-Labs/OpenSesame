import { overlapCast } from "@opensesame/os-domain";
import {
  assertFailClosedStatuses,
  assertNoSecretFields,
} from "@opensesame/testing";
import { describe, expect, it } from "vitest";
import {
  CreateClaimRequestSchema,
  CreateClaimResponseSchema,
} from "../claims.js";
import { PrincipalMeResponseSchema } from "../principals.js";
import {
  TaskBusConfigSchema as Config,
  GetTaskBusResponseSchema as Get,
  PingTaskBusResponseSchema as Ping,
  PutTaskBusResponseSchema as Put,
  PutTaskBusRequestSchema as PutRequest,
  type TaskBusConfigWire,
  FORBIDDEN_TASKBUS_RESPONSE_KEYS as forbiddenKeys,
} from "../taskbus.js";
import { taskBusOpenApi } from "../taskbus.openapi.js";

const { get, put } = taskBusOpenApi.paths["/api/v1/operator/taskbus"];
const { post: ping } = taskBusOpenApi.paths["/api/v1/operator/taskbus/ping"];
const { TaskBusConfig: schema, PutTaskBusRequest } =
  taskBusOpenApi.components.schemas;
const props = Object.keys(schema.properties);

const memory = { backend: "memory", source: "default", status: "ok" } as const;
const nats = (nats_url: string) => ({ backend: "nats" as const, nats_url });
const local = nats("nats://127.0.0.1:4222");
const stored = { source: "stored", last_error: null } as const;
const sample = { ...local, ...stored, status: "ok" };
const secrets = ["access_token", "refresh_token", "client_secret", "pem"];

function rejectHttp(url: string) {
  expect(() => PutRequest.parse(nats(url))).toThrow();
}
function rejectLeak(config: TaskBusConfigWire) {
  expect(() => Config.parse({ ...config, access_token: "leak" })).toThrow();
}

describe("PACT — published contracts fail closed", () => {
  it("TaskBus OpenAPI documents authz and forbids secret fields", () => {
    assertFailClosedStatuses(get.responses, ["401", "403"]);
    assertFailClosedStatuses(put.responses, ["400", "401", "403"]);
    assertFailClosedStatuses(ping.responses, ["401", "403", "422"]);
    assertNoSecretFields(overlapCast(schema));
    for (const leak of forbiddenKeys) expect(props).not.toContain(leak);
  });
  it("Zod parsers reject attacker-controlled extras and http NATS URLs", () => {
    rejectHttp("http://evil.example/nats");
    rejectLeak(memory);
    const bad = { type: "not-a-claim", targetManifest: {} };
    expect(() => CreateClaimRequestSchema.parse(bad)).toThrow();
  });

  it("success envelopes do not smuggle unexpected secrets", () => {
    const claim = CreateClaimResponseSchema.parse({
      claimId: "clm_1",
      claimToken: "osc_clm_abcdefghijklmnopqrstuvwxyz012345",
      userCode: "ABCD-EFGH",
      verificationUri: "https://id.example/v1/claims/clm_1/verify",
      expiresAt: "2026-08-18T00:00:00.000Z",
      targetManifestDigest: "sha256:abc",
      pollIntervalSeconds: 5,
    });
    assertNoSecretFields(claim, ["claimToken"]);
    const me = PrincipalMeResponseSchema.parse({
      id: "prn_1",
      state: "provisional",
      assurance: "provisional",
      createdAt: "2026-08-18T00:00:00.000Z",
      updatedAt: "2026-08-18T00:00:00.000Z",
      version: 1,
      identities: [],
    });
    assertNoSecretFields(me);
  });

  it("property: claim types round-trip and unknown types fail closed", () => {
    const types = [
      "principal",
      "agent",
      "project",
      "resource_bundle",
      "device",
      "connection",
    ] as const;
    for (const type of types) {
      const parsed = CreateClaimRequestSchema.parse({
        type,
        targetManifest: { kind: type },
        ttlSeconds: 60,
      });
      expect(parsed.type).toBe(type);
    }
    for (const type of ["implicit", "admin", "secret", ""]) {
      const input = { type, targetManifest: {} };
      expect(CreateClaimRequestSchema.safeParse(input).success).toBe(false);
    }
  });

  it("chaos: extra credential fields on TaskBus configs are rejected", () => {
    for (const key of secrets) {
      const input = { ...memory, [key]: "nope" };
      expect(Config.safeParse(input).success).toBe(false);
    }
  });
});

function expectApplied(taskbus: TaskBusConfigWire) {
  expect(Put.parse({ taskbus, applied: true }).applied).toBe(true);
}

describe("taskbus contract", () => {
  it("parses operator GET/PUT/PING shapes", () => {
    expect(Config.parse(sample).backend).toBe("nats");
    expect(Get.parse({ taskbus: sample }).taskbus.source).toBe("stored");
    const request = nats("nats://box.tail.ts.net:4222");
    expect(PutRequest.parse(request).nats_url).toContain("tail");
    expectApplied(sample);
    const taskbus = { ...sample, status: "reachable" };
    expect(Ping.parse({ ok: true, taskbus }).ok).toBe(true);
  });

  it("rejects http URLs and unknown fields", () => {
    rejectHttp("http://127.0.0.1:4222");
    rejectLeak(sample);
    for (const key of forbiddenKeys) {
      expect(() => Config.parse({ ...sample, [key]: "secret" })).toThrow();
    }
  });

  it("allows memory backend without nats_url", () => {
    expect(Config.parse(memory).backend).toBe("memory");
  });
});

describe("taskbus OpenAPI contract suite", () => {
  it("documents GET/PUT/PING paths with auth and status codes", () => {
    const ref = expect.anything();
    expect(get.responses).toMatchObject({
      200: ref,
      401: ref,
      403: ref,
    });
    expect(put.responses).toMatchObject({
      200: ref,
      400: ref,
      409: ref,
    });
    expect(ping.responses).toMatchObject({ 200: ref, 422: ref });
  });
  it("keeps OpenAPI schema enums aligned with Zod parsers", () => {
    const { backend, source } = schema.properties;
    expect(backend.enum).toEqual(["memory", "nats"]);
    expect(source.enum).toEqual(["env", "stored", "default"]);
    expect(schema.additionalProperties).toBe(false);
    expect(PutTaskBusRequest.additionalProperties).toBe(false);
    expect(() => PutRequest.parse({ ...local, extra: true })).toThrow();
  });
  it("Zod accepts fixtures that match OpenAPI success bodies", () => {
    const tls = nats("tls://box.tail.ts.net:4222");
    const config = { ...tls, ...stored, status: "applied" };
    expect(Get.parse({ taskbus: config }).taskbus.status).toBe("applied");
    expectApplied(config);
    const taskbus = { ...config, status: "unreachable" };
    const hint = "Host could not reach NATS";
    expect(Ping.parse({ ok: false, taskbus, hint }).ok).toBe(false);
  });
  it("forbids secret fields on TaskBusConfig schema", () => {
    const forbidden = [...secrets, "webhook_secret", "private_key"];
    for (const key of forbidden) expect(props).not.toContain(key);
  });
});
