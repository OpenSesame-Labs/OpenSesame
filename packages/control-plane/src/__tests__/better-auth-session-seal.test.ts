import {
  MemoryPrincipalMappingStore,
  createUpstreamAuth,
} from "@opensesame/auth-upstream";
import {
  createEventSealer,
  openSecretText,
  sealSecretText,
} from "@opensesame/database";
import * as schema from "@opensesame/database/schema";
import { overlapCast } from "@opensesame/os-domain";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { expect, it } from "vitest";
import { createControlPlane } from "../create-app.js";
import { resolveProvisionalSession } from "../middleware/auth.js";
import { principalForBetterAuthSubject } from "../services/better-auth-bridge.js";
import { firstPartyMagicRequest } from "./magic-link-first-party.fixture.js";
import { migratedPGlite } from "./migrated-pglite.js";

type Session = { id: string; userId: string; token: string; expiresAt: Date };
interface InternalAdapter {
  createUser(input: {
    name: string;
    email: string;
    emailVerified: boolean;
  }): Promise<{ id: string }>;
  createSession(userId: string): Promise<Session>;
  findSession(token: string): Promise<{ session: Session } | null>;
  findSessions(tokens: string[]): Promise<{ session: Session }[]>;
  listSessions(userId: string): Promise<Session[]>;
  updateSession(
    token: string,
    update: { expiresAt: Date },
  ): Promise<Session | null>;
  deleteSession(token: string): Promise<void>;
  deleteSessions(tokens: string[]): Promise<void>;
}

it("persists sealed BetterAuth sessions while preserving real session lifecycle", async () => {
  const client = await migratedPGlite();
  try {
    await client.waitReady;
    const db = drizzle(client, { schema });
    const sealer = createEventSealer("session-test-key");
    const bundle = createUpstreamAuth({
      baseURL: "http://127.0.0.1:8788",
      basePath: "/auth",
      secret: "session-test-secret-with-enough-entropy",
      trustedOrigins: [],
      mappingStore: new MemoryPrincipalMappingStore(),
      magicLink: { sendMagicLink: async () => {} },
      database: {
        drizzle: db,
        schema: {
          user: schema.betterAuthUsers,
          session: schema.betterAuthSessions,
          account: schema.betterAuthAccounts,
          verification: schema.betterAuthVerifications,
        },
        accountSecrets: {
          lookup: (purpose, value) => sealer.lookupToken(purpose, value),
          seal: (purpose, owner, value) =>
            sealSecretText(sealer, purpose, owner, value),
          open: (purpose, owner, value) =>
            openSecretText(sealer, purpose, owner, value),
        },
      },
    });
    const context: { internalAdapter: InternalAdapter } = overlapCast(
      await bundle.auth.$context,
    );
    const adapter = context.internalAdapter;
    const user = await adapter.createUser({
      name: "Alice",
      email: "alice@example.test",
      emailVerified: true,
    });
    const session = await adapter.createSession(user.id);
    const [raw] = await db.select().from(schema.betterAuthSessions);
    expect(raw?.token).not.toBe(session.token);
    expect(raw?.token).toMatch(/^oslookup1\./);
    expect(raw?.sealedToken).not.toContain(session.token);
    expect(raw?.sealedToken).toContain("osev2.");
    expect((await adapter.findSession(session.token))?.session.token).toBe(
      session.token,
    );
    expect(await adapter.findSession(raw?.token ?? "")).toBeNull();
    expect((await adapter.listSessions(user.id))[0]?.token).toBe(session.token);
    expect(
      (await adapter.findSessions([session.token]))[0]?.session.token,
    ).toBe(session.token);
    const expiresAt = new Date(Date.now() + 120_000);
    expect(
      (await adapter.updateSession(session.token, { expiresAt }))?.token,
    ).toBe(session.token);
    await adapter.deleteSession(session.token);
    expect(await adapter.findSession(session.token)).toBeNull();
    const first = await adapter.createSession(user.id);
    const second = await adapter.createSession(user.id);
    await adapter.deleteSessions([first.token, second.token]);
    expect(await adapter.listSessions(user.id)).toEqual([]);
    const tampered = await adapter.createSession(user.id);
    const rival = await adapter.createUser({
      name: "Bob",
      email: "bob@example.test",
      emailVerified: true,
    });
    await db
      .update(schema.betterAuthSessions)
      .set({ userId: rival.id })
      .where(eq(schema.betterAuthSessions.id, tampered.id));
    await expect(adapter.findSession(tampered.token)).rejects.toThrow(
      "could not be opened",
    );
  } finally {
    await client.close();
  }
}, 60_000);

type SignInOptions = { corsOrigins: string[] };
async function returningUser(options?: SignInOptions) {
  const { app, ctx } = createControlPlane({
    config: {
      port: 0,
      publicUrl: "http://localhost",
      issuer: "http://localhost",
      ...options,
    },
  });
  await ctx.systemPrincipalReady;
  return {
    app,
    ctx,
    setEpoch: (principalId: string, generation: number, operations: string[]) =>
      ctx.stores.principalSessionEpochs.set(principalId, {
        generation,
        operations,
      }),
    async verify(
      principalId: string,
      session: { principalId: string; accessToken: string },
    ) {
      expect(session.principalId).toBe(principalId);
      expect(
        await resolveProvisionalSession(ctx, session.accessToken),
      ).toMatchObject({ principalId });
    },
  };
}
const pagesOrigin = "https://pages.example.test";

it("does not publish a returning magic-link session while deprovisioning is fenced", async () => {
  const { ctx, setEpoch, verify } = await returningUser();
  const subject = {
    id: "ba_returning_user",
    email: "returning@example.test",
    emailVerified: true,
  };
  const initial = await principalForBetterAuthSubject(ctx, subject);
  const sessionsBefore = await ctx.stores.provisionalSessions.size;
  const tokensBefore = await ctx.stores.provisionalTokens.size;
  await setEpoch(initial.principalId, 1, ["organization:deprovision"]);

  let refused = false;
  try {
    await principalForBetterAuthSubject(ctx, subject);
  } catch (error) {
    expect(error).toMatchObject({ code: "session_interrupted" });
    refused = true;
  }
  expect(refused).toBe(true);
  expect(await ctx.stores.provisionalSessions.size).toBe(sessionsBefore);
  expect(await ctx.stores.provisionalTokens.size).toBe(tokensBefore);

  await setEpoch(initial.principalId, 2, []);
  const retried = await principalForBetterAuthSubject(ctx, subject);
  await verify(initial.principalId, retried);
});

it("tells a returning email user to request a new link after an interrupted sign-in", async () => {
  const { ctx, app, setEpoch, verify } = await returningUser({
    corsOrigins: [pagesOrigin],
  });
  const email = "fenced-link@example.test";
  const requestLink = async () => {
    const attempt = firstPartyMagicRequest(email, pagesOrigin);
    const response = await app.request(
      "/v1/auth/sign-in/magic-link",
      attempt.init,
    );
    expect(response.status).toBe(200);
    const message: { text?: string } = overlapCast(
      JSON.parse(ctx.mailer.outbox.at(-1)?.body ?? "{}"),
    );
    const link = message.text?.match(/https?:\/\/\S+/)?.[0];
    if (!link) throw new Error("Expected a sign-in link");
    return { link: new URL(link), attempt };
  };
  const confirm = (link: URL) =>
    app.request(link.pathname, {
      method: "POST",
      body: new URLSearchParams(link.hash.slice(1)),
    });
  const finish = async (value: Awaited<ReturnType<typeof requestLink>>) => {
    const response = await confirm(value.link);
    expect(response.status).toBe(303);
    const target = new URL(response.headers.get("location") ?? "");
    return app.request("/v1/auth/magic-link/exchange", {
      method: "POST",
      headers: { "content-type": "application/json", origin: pagesOrigin },
      body: JSON.stringify({
        code: target.searchParams.get("magic_code"),
        codeVerifier: value.attempt.verifier,
        state: value.attempt.state,
      }),
    });
  };

  const first = await finish(await requestLink());
  expect(first.status).toBe(200);
  const initial: { principalId: string } = overlapCast(await first.json());
  await setEpoch(initial.principalId, 1, ["organization:deprovision"]);
  const interruptedLink = await requestLink();
  const interrupted = await finish(interruptedLink);
  expect(interrupted.status).toBe(409);
  expect(await interrupted.json()).toEqual({
    error: "session_interrupted",
    message: "Sign-in was interrupted. Request a new sign-in link.",
  });
  expect((await confirm(interruptedLink.link)).status).toBe(401);

  await setEpoch(initial.principalId, 2, []);
  const retried = await finish(await requestLink());
  expect(retried.status).toBe(200);
  const session: {
    principalId: string;
    accessToken: string;
  } = overlapCast(await retried.json());
  await verify(initial.principalId, session);
});
