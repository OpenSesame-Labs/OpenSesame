import { overlapCast } from "@opensesame/os-domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createControlPlane } from "../create-app.js";

import {
  auth,
  createOrg,
  mockHostFetch,
  provisional,
  readOrg,
  baseTestConfig as testConfig,
  verified,
} from "./organization-tenant-fixture.js";

function approvalBody(organization_id?: string) {
  return JSON.stringify({ user_code: "ABCD-EFGH", organization_id });
}
function submit(
  app: ReturnType<typeof createControlPlane>["app"],
  token: string,
  body = approvalBody(),
) {
  return app.request("/v1/device/approve", {
    method: "POST",
    headers: { ...auth(token), "content-type": "application/json" },
    body,
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("device approve edge cases", () => {
  it("requires a configured operator token", async () => {
    const { app } = createControlPlane({
      config: { ...testConfig(), operatorToken: "" },
    });
    const created = await provisional(app);
    const res = await submit(app, created.accessToken);
    expect(res.status).toBe(503);
    expect(overlapCast(await res.json()).error).toBe(
      "operator_token_unconfigured",
    );
  });

  it("requires a user_code in a JSON object body", async () => {
    const { app } = createControlPlane({ config: testConfig() });
    const created = await provisional(app);

    const notJson = await submit(app, created.accessToken, "not json at all{");
    expect(notJson.status).toBe(400);

    const missing = await submit(
      app,
      created.accessToken,
      JSON.stringify({ user_code: "   " }),
    );
    expect(missing.status).toBe(400);
    expect(overlapCast(await missing.json()).error).toBe("invalid_request");
  });

  it("requires disambiguation when the principal holds several memberships", async () => {
    const { app } = createControlPlane({ config: testConfig() });
    const owner = await verified(app, "device-multi-org");
    // Personal workspace plus one created organization.
    const created = await createOrg(app, owner.accessToken, "second-org");
    expect(created.status).toBe(201);
    const organization = await readOrg(created);

    const res = await submit(app, owner.accessToken);
    expect(res.status).toBe(400);
    expect(overlapCast(await res.json()).error).toBe(
      "organization_id_required",
    );
    const host = mockHostFetch(() =>
      Promise.resolve(Response.json({ ok: true })),
    );
    const selected = await submit(
      app,
      owner.accessToken,
      approvalBody(organization.id),
    );
    expect(selected.status).toBe(200);
    const forwarded = JSON.parse(String(host.mock.calls[0]?.[1]?.body));
    expect(forwarded).toMatchObject({
      user_code: "ABCD-EFGH",
      principal: owner.principalId,
      organization_id: organization.id,
      organization_role: "owner",
    });
    expect(forwarded.membership_incarnation).toMatch(/^[0-9a-f-]{36}$/);
    expect(forwarded.authority_revision).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("explains when the account has no organization and bootstrap is disabled", async () => {
    const { app } = createControlPlane({
      config: { ...testConfig(), bootstrapPersonalOrganization: false },
    });
    const created = await provisional(app);
    const res = await submit(app, created.accessToken);
    expect(res.status).toBe(403);
    expect(overlapCast(await res.json()).error).toBe(
      "organization_membership_required",
    );
  });

  it("denies approval into organizations the caller cannot use", async () => {
    const { app, ctx } = createControlPlane({ config: testConfig() });
    const owner = await verified(app, "device-deny-owner");
    const other = await verified(app, "device-deny-other");
    const foreignOrg = await readOrg(
      await createOrg(app, other.accessToken, "foreign-org"),
    );

    // Not a member.
    const notMember = await submit(
      app,
      owner.accessToken,
      approvalBody(foreignOrg.id),
    );
    expect(notMember.status).toBe(403);
    expect(overlapCast(await notMember.json()).error).toBe(
      "organization_access_denied",
    );

    // A suspended organization denies even its owner.
    const stored = await ctx.stores.organizations.get(foreignOrg.id);
    if (!stored) throw new Error("org missing");
    await ctx.stores.organizations.set(foreignOrg.id, {
      ...stored,
      state: "suspended",
    });
    const suspendedOrg = await submit(
      app,
      other.accessToken,
      approvalBody(foreignOrg.id),
    );
    expect(suspendedOrg.status).toBe(403);
  });

  it("maps Host failures to statuses and keeps the operator token server-side", async () => {
    const { app } = createControlPlane({ config: testConfig() });
    // A fresh principal per probe: the per-principal device throttle is
    // deliberately lower than the Host's deployment-global failure fence.
    const approve = async () => {
      const owner = await provisional(app);
      return submit(app, owner.accessToken);
    };

    const fetchSpy = mockHostFetch(() =>
      Promise.resolve(new Response("gone", { status: 404 })),
    );
    const notFound = await approve();
    expect(notFound.status).toBe(404);
    expect(overlapCast(await notFound.json()).error).toBe(
      "host_approval_failed",
    );

    fetchSpy.mockResolvedValue(new Response("boom", { status: 500 }));
    const badGateway = await approve();
    expect(badGateway.status).toBe(502);
    expect(overlapCast(await badGateway.json()).error).toBe(
      "host_approval_failed",
    );

    fetchSpy.mockRejectedValue(new Error("connection refused"));
    const unreachable = await approve();
    expect(unreachable.status).toBe(502);
    expect(overlapCast(await unreachable.json()).error).toBe(
      "host_api_unreachable",
    );

    // Host bodies are never consumed or reflected, including secret-shaped text.
    fetchSpy.mockResolvedValue(
      new Response("secret-sentinel", { status: 200 }),
    );
    const plain = await approve();
    expect(plain.status).toBe(200);
    expect(await plain.json()).toEqual({ ok: true, status: 200 });
  });

  it("fails closed when the Host API URL is not a plain HTTP(S) base", async () => {
    expect(() =>
      createControlPlane({
        config: { ...testConfig(), hostApiUrl: "ftp://host.example" },
      }),
    ).toThrow(/Invalid deployment endpoint/);
  });
});
