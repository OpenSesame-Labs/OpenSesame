import { createCipheriv, hkdfSync, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { EventSealError, createEventSealer } from "../src/event-seal.js";
import { sealOidcRow } from "../src/oidc-seal.js";
import { withSealedSecrets } from "../src/repos/sealed-secrets.js";
import { sealLegacySecrets } from "../src/repos/sealed-secrets-sweep.js";
import { sealLegacySessions } from "../src/repos/sealed-sessions-sweep.js";
import * as schema from "../src/schema/index.js";
import { makePrincipal } from "./factories.js";
import { type PgTestContext, usePgContext } from "./pg-harness.js";

// The sweep scans every table. Keep the two fixture roots in separate databases.
function useGate(root: string) {
  const sealer = createEventSealer(root);
  let ctx: PgTestContext;
  usePgContext((context) => {
    ctx = context;
  });
  const sweep = (migrate = false) => sealLegacySecrets(ctx.db, sealer, migrate);
  async function expectRefusal<T>(read: () => Promise<T>) {
    const before = await read();
    await expect(sweep()).rejects.toBeInstanceOf(EventSealError);
    const unchanged = await read();
    expect(unchanged).toEqual(before);
    return unchanged;
  }
  return () => ({ ...ctx, sealer, sweep, expectRefusal });
}

const restart = useGate("restart gate fixture root");

it("refuses session marker removal on restart without resetting its bearer index", async () => {
  const { db, sealer, sweep, expectRefusal } = restart();
  await db.insert(schema.betterAuthUsers).values({
    id: "restart-owner",
    name: "fixture",
    email: "restart@fixture.test",
  });
  await db.insert(schema.betterAuthSessions).values({
    id: "restart-session",
    userId: "restart-owner",
    token: "restart-bearer",
    expiresAt: new Date(Date.now() + 60_000),
  });
  expect(await sealLegacySessions(db, sealer, true)).toBe(1);
  const sessions = schema.betterAuthSessions;
  const [original] = await db.select().from(sessions);
  if (!original) throw new Error("missing fixture");
  const id = eq(sessions.id, original.id);
  await db.update(sessions).set({ sealedToken: null }).where(id);
  const unchanged = await expectRefusal(() => db.select().from(sessions));
  expect(unchanged).toHaveLength(1);
  await db
    .update(sessions)
    .set({ sealedToken: original.sealedToken })
    .where(id);
  expect(await sweep()).toBe(0);
});

it.each(["marker-only", "payload-and-marker"])(
  "refuses OIDC %s downgrade on restart without rewriting storage",
  async (mode) => {
    const { db, sealer, sweep, expectRefusal } = restart();
    const original = sealOidcRow(
      sealer,
      "RefreshToken",
      `restart-token-${mode}`,
      {
        accountId: "customer-a",
        clientId: "fixture-client",
        jti: "private-bearer",
      },
    );
    const payloads = schema.oidcPayloads;
    const id = eq(payloads.id, original.id);
    await db.insert(payloads).values(original);
    await db
      .update(payloads)
      .set({
        sealScope: null,
        payload:
          mode === "marker-only"
            ? original.payload
            : { accountId: "foreign-customer", jti: "old-private-bearer" },
      })
      .where(id);
    await expectRefusal(() => db.select().from(payloads).where(id));
    await db.update(payloads).set(original).where(id);
    expect(await sweep()).toBe(0);
  },
);

const root = "runtime downgrade fixture root";
const runtime = useGate(root);

function legacy(value: string): string {
  const key = Buffer.from(
    hkdfSync("sha256", root, "", "opensesame:event-seal:v1", 32),
  );
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from("webhook_endpoints.secret"));
  const packed = Buffer.concat([
    nonce,
    cipher.update(JSON.stringify({ value })),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return JSON.stringify({ $sealed: `osev1.${packed.toString("base64url")}` });
}

it.each(["plaintext", "osev1"])(
  "rejects %s customer replay at runtime but permits explicit migration",
  async (format) => {
    const { db, repos, sealer, sweep, expectRefusal } = runtime();
    const owner = await repos.principals.create(makePrincipal());
    const { webhookEndpoints } = withSealedSecrets(repos, sealer);
    const id = `runtime-downgrade-${format}`;
    const hooks = schema.webhookEndpoints;
    const match = eq(hooks.id, id);
    const read = async () =>
      (await db.select().from(hooks).where(match))[0]?.secret;
    await webhookEndpoints.create({
      id,
      principalId: owner.id,
      url: "https://fixture.example/hook",
      secret: "current-secret",
      createdAt: new Date(),
    });
    const secret = "foreign-customer-secret";
    const replacement = format === "plaintext" ? secret : legacy(secret);
    await db.update(hooks).set({ secret: replacement }).where(match);
    await expect(webhookEndpoints.getById(id)).rejects.toBeInstanceOf(
      EventSealError,
    );
    const unchanged = await expectRefusal(read);
    expect(unchanged).toBe(replacement);
    expect(await sweep(true)).toBe(1);
    expect((await webhookEndpoints.getById(id))?.secret).toBe(secret);
    expect(await read()).toContain("osev2.");
    expect(await sweep()).toBe(0);
  },
);
