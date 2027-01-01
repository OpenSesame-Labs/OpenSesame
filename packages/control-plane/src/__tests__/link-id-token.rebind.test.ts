import { overlapCast } from "@opensesame/os-domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createControlPlane } from "../create-app.js";
import {
  orgAssertionSeams,
  resetOrgAssertionCaches,
} from "../routes/org-assertion.js";
import { guest, link, readMe, stubIssuer } from "./link-id-token-kit.js";

async function linkedGuest(subject: string) {
  const sign = await stubIssuer();
  const { app } = createControlPlane();
  const first = await guest(app);
  const token = await sign(subject);
  expect((await link(app, first.accessToken, token)).status).toBe(201);
  return { app, first, token, sign };
}

describe("an id_token for a subject another principal already owns", () => {
  const originalDiscover = orgAssertionSeams.discoverJwksUri;

  afterEach(() => {
    orgAssertionSeams.discoverJwksUri = originalDiscover;
    resetOrgAssertionCaches();
    vi.unstubAllGlobals();
  });

  it("rebinds a throwaway provisional to the existing principal on return sign-in", async () => {
    const { app, first, token } = await linkedGuest("returning@upstream");

    // The same person returns with no surviving session: a fresh throwaway
    // provisional is minted for the trip, but the verified identity must
    // land back on the original principal and rebind the session there.
    const second = await guest(app);
    expect(second.principalId).not.toBe(first.principalId);
    const rebound = await link(app, second.accessToken, token);
    expect(rebound.status).toBe(200);
    const body = overlapCast(await rebound.json());
    expect(body.principalId).toBe(first.principalId);
    expect(body.accessToken).toBeTruthy();
    const me = await readMe(app, String(body.accessToken));
    expect(overlapCast(await me.json()).id).toBe(first.principalId);
  });

  it("keeps the rebound session alive when the old Bearer is revoked without its cookie", async () => {
    // The client's rebind ends the throwaway session by Bearer alone,
    // withholding cookies: the revoke route ends every credential a
    // request presents, and the cookie already names the rebound session.
    const { app, first, token } = await linkedGuest("surviving@upstream");
    const second = await guest(app);
    const rebound = await link(app, second.accessToken, token);
    expect(rebound.status).toBe(200);
    const body = overlapCast(await rebound.json());
    const cookie = rebound.headers.get("set-cookie") ?? "";
    expect(cookie).toContain(body.accessToken);

    // The rebind itself ends the session that presented the link: the
    // throwaway Bearer is already dead before any client cleanup runs.
    const oldMe = await readMe(app, second.accessToken);
    expect(oldMe.status).toBe(401);
    // The client's own end-of-previous-session revoke (Bearer only, no
    // cookie) afterwards is a harmless no-op against the dead Bearer.
    const revoke = await app.request("/v1/principals/provisional/revoke", {
      method: "POST",
      headers: { authorization: `Bearer ${second.accessToken}` },
    });
    expect([204, 401]).toContain(revoke.status);
    // The rebound session survives, by Bearer and by its cookie alike.
    const bearerMe = await readMe(app, String(body.accessToken));
    expect(bearerMe.status).toBe(200);
    expect(overlapCast(await bearerMe.json()).id).toBe(first.principalId);
    const cookieMe = await app.request("/v1/principals/me", {
      headers: { cookie: cookie.split(";")[0] ?? "" },
    });
    expect(cookieMe.status).toBe(200);
    expect(overlapCast(await cookieMe.json()).id).toBe(first.principalId);
  });

  it("ends a distinct cookie session the rebind request also carried", {
    timeout: 30_000,
  }, async () => {
    // Bearer [REDACTED] in the auth middleware, so the cookie session is
    // never the authenticated one — but the rebind overwrites the cookie,
    // and its server row must not linger live as an orphan.
    const { app, first, token } = await linkedGuest("orphan@upstream");

    const bearerGuest = await guest(app);
    const cookieGuest = await guest(app);
    const rebound = await link(
      app,
      bearerGuest.accessToken,
      token,
      `os_provisional=${cookieGuest.accessToken}`,
    );
    expect(rebound.status).toBe(200);
    expect(overlapCast(await rebound.json()).principalId).toBe(
      first.principalId,
    );

    const bearerMe = await readMe(app, bearerGuest.accessToken);
    expect(bearerMe.status).toBe(401);
    const cookieMe = await readMe(app, cookieGuest.accessToken);
    expect(cookieMe.status).toBe(401);
  });

  // Two signings and three link round-trips: give loaded CI room.
  it("still refuses a registered caller whose subject another principal owns", {
    timeout: 30_000,
  }, async () => {
    const { app, sign, token: theirs } = await linkedGuest("theirs@upstream");
    // A second principal with its own verified identity is registered, not
    // a throwaway: presenting the first subject is a collision, not a
    // rebind — merging two real accounts takes dual authentication.
    const second = await guest(app);
    expect(
      (await link(app, second.accessToken, await sign("mine@upstream"))).status,
    ).toBe(201);
    const refused = await link(app, second.accessToken, theirs);
    expect(refused.status).toBe(409);
    expect(overlapCast(await refused.json()).accessToken).toBeUndefined();
  });
});
