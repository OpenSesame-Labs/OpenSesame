import { type JsonValue, overlapCast } from "@opensesame/os-domain";
import { describe, expect, it, vi } from "vitest";
import { createControlPlane } from "../create-app.js";
import {
  createTestControlPlane,
  provisional,
} from "./control-plane-fixture.js";

async function projectSession() {
  const { app, ctx } = createControlPlane({
    config: {
      port: 0,
      publicUrl: "http://127.0.0.1:8788",
      issuer: "http://127.0.0.1:8788",
      allowDevDefaults: true,
    },
  });
  const session: { principalId: string; accessToken: string } = overlapCast(
    await provisional(app),
  );
  function request(path: string, body: JsonValue, method = "POST") {
    return app.request(path, {
      method,
      headers: {
        authorization: `Bearer ${session.accessToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  }
  return { app, ctx, session, request };
}
describe("live principal state on authenticated requests", () => {
  it("stops honouring a session as soon as its principal is suspended", async () => {
    const { app, ctx, session } = await projectSession();
    const principal = await ctx.repos.principals.getById(session.principalId);
    if (!principal) throw new Error("principal missing");

    const me = () =>
      app.request("/v1/principals/me", {
        headers: { authorization: `Bearer ${session.accessToken}` },
      });
    expect((await me()).status).toBe(200);

    await ctx.repos.principals.update(
      principal.id,
      { state: "suspended", updatedAt: ctx.clock() },
      principal.version,
    );

    const after = await me();
    // Authentication itself is withdrawn, not merely one route's permission:
    // the middleware must not leave a suspended principal on the context.
    expect(after.status).toBe(401);
  });
});

describe("project body and slug fences", () => {
  it("reserves the personal slug for personal projects", async () => {
    const { request } = await projectSession();
    const res = await request("/v1/projects/temporary", {
      name: "Impostor",
      slug: "personal",
    });
    expect(res.status).toBe(400);
    expect(overlapCast(await res.json()).error).toBe("validation_error");
  });

  it("refuses a non-object PATCH body instead of throwing", async () => {
    const { request } = await projectSession();
    const created = await request("/v1/projects", {
      displayName: "Body Fence",
    });
    expect(created.status).toBe(201);
    const project = overlapCast(await created.json());

    const patched = await request(`/v1/projects/${project.id}`, null, "PATCH");
    expect(patched.status).toBe(400);
    expect(overlapCast(await patched.json()).error).toBe("validation_error");
  });
});

/**
 * What a client is told when a request goes wrong. A body that is not JSON
 * is the client's mistake: a 400 that names it and raises no alarm. Anything
 * else that throws is the server's: a 500 with a correlation id to quote,
 * the details logged and never sent (`app.ts` onError, `json-body.ts`).
 */
describe("error responses", () => {
  async function loggedSession() {
    const { app, ctx } = createTestControlPlane();
    const logged = vi.spyOn(ctx.log, "error").mockImplementation(() => {});
    const created = await app.request("/v1/principals/provisional", {
      method: "POST",
    });
    const { accessToken } = overlapCast(await created.json());
    function claim(correlationId: string, body: string) {
      return app.request("/v1/claims", {
        method: "POST",
        headers: {
          authorization: `Bearer ${accessToken}`,
          "content-type": "application/json",
          "x-correlation-id": correlationId,
        },
        body,
      });
    }
    return { ctx, claim, logged };
  }
  it("answers a body that is not JSON with a 400, not a logged 500", async () => {
    const { claim, logged } = await loggedSession();

    for (const body of ["{not json", ""]) {
      const res = await claim("corr-400", body);
      expect(res.status).toBe(400);
      const answer = overlapCast(await res.json());
      expect(answer.error).toBe("invalid_json");
      expect(answer.correlationId).toBe("corr-400");
    }
    expect(logged).not.toHaveBeenCalled();
  });

  it("turns an unhandled throw into a correlated 500, not a stack trace", async () => {
    const { ctx, claim, logged } = await loggedSession();
    // A store that fails mid-request: the message must reach the log, never
    // the client.
    vi.spyOn(ctx.repos.principals, "getById").mockRejectedValue(
      new Error("database at 10.0.0.7 refused the connection"),
    );

    const res = await claim(
      "corr-500",
      JSON.stringify({ type: "principal", targetManifest: {} }),
    );
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain("10.0.0.7");
    const body = overlapCast(JSON.parse(text));
    expect(body.error).toBe("internal_error");
    expect(body.correlationId).toBe("corr-500");
    expect(logged).toHaveBeenCalledOnce();
  });
});
