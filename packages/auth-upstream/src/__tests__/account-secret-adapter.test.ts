import { createHash } from "node:crypto";
import type { Account, Session, User, Verification } from "better-auth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { describe, expect, it } from "vitest";
import {
  type AccountSecretCodec,
  sealedAccountAdapter,
} from "../account-secret-adapter.js";

const codec: AccountSecretCodec = {
  lookup: (purpose, value) =>
    createHash("sha256")
      .update(JSON.stringify([purpose, value]))
      .digest("hex"),
  seal: (purpose, owner, value) =>
    `sealed:${Buffer.from(JSON.stringify([purpose, owner, value])).toString("base64url")}`,
  open(purpose, owner, value) {
    if (!value.startsWith("sealed:")) throw new Error("unsealed secret");
    const [storedPurpose, storedOwner, plaintext] = JSON.parse(
      Buffer.from(value.slice(7), "base64url").toString(),
    );
    if (storedPurpose !== purpose || storedOwner !== owner)
      throw new Error("wrong secret context");
    return plaintext;
  },
};

type AdapterRows = {
  account: Account[];
  session: Session[];
  user: User[];
  verification: Verification[];
};
function fixture() {
  const rows: AdapterRows = {
    account: [],
    session: [],
    user: [],
    verification: [],
  };
  return { rows, database: sealedAccountAdapter(memoryAdapter(rows), codec) };
}

const owner = (value: string) => ({
  model: "account",
  where: [{ field: "userId", value }],
});
const access = () => ({ ...owner("alice"), select: ["accessToken"] });
const secrets = {
  accessToken: "access-plaintext",
  refreshToken: "refresh-plaintext",
  idToken: "id-plaintext",
  password: "password-hash",
};
const account = (userId = "alice", accountId = "subject-a") => ({
  model: "account",
  data: {
    userId,
    accountId,
    providerId: "upstream",
    ...secrets,
    createdAt: new Date(),
    updatedAt: new Date(),
  },
});

async function twoOwners() {
  const { rows, database } = fixture();
  const adapter = database({});
  await adapter.create(account());
  await adapter.create(account("bob", "subject-b"));
  return { rows, adapter };
}

describe("account secret persistence", () => {
  it("seals every account secret and reads selected fields transparently", async () => {
    const { rows, database } = fixture();
    const adapter = database({});
    const created = await adapter.create(account());
    expect(created.accessToken).toBe("access-plaintext");
    for (const secret of Object.values(secrets))
      expect(JSON.stringify(rows.account)).not.toContain(secret);
    const found = await adapter.findOne(access());
    expect(found).toEqual({ accessToken: "access-plaintext" });
  });

  it("updates secrets and applies bulk writes with each account owner", async () => {
    const { rows, adapter } = await twoOwners();
    await adapter.update({
      ...owner("alice"),
      update: { accessToken: "replacement" },
    });
    expect(JSON.stringify(rows.account)).not.toContain("replacement");
    expect(
      await adapter.updateMany({
        model: "account",
        where: [{ field: "providerId", value: "upstream" }],
        update: { refreshToken: "bulk-replacement" },
      }),
    ).toBe(2);
    const found = await adapter.findMany<{ refreshToken: string }>({
      model: "account",
    });
    expect(found.map((row) => row.refreshToken)).toEqual([
      "bulk-replacement",
      "bulk-replacement",
    ]);
  });

  it("keeps transaction adapters sealed", async () => {
    const { rows, database } = fixture();
    const adapter = database({});
    await adapter.transaction(async (transaction) => {
      await transaction.create(account());
      await transaction.update({
        ...owner("alice"),
        update: { accessToken: "transaction-token" },
      });
      expect(await transaction.findOne(access())).toEqual({
        accessToken: "transaction-token",
      });
    });
    expect(JSON.stringify(rows.account)).not.toContain("transaction-token");
  });

  it("rejects transplanted ciphertext and account identity mutation", async () => {
    const { rows, adapter } = await twoOwners();
    await expect(
      adapter.update({
        ...owner("alice"),
        update: { userId: "bob" },
      }),
    ).rejects.toThrow("immutable");
    const [first, second] = rows.account;
    if (!first || !second) throw new Error("missing account fixtures");
    second.accessToken = first.accessToken;
    await expect(adapter.findOne(owner("bob"))).rejects.toThrow(
      "wrong secret context",
    );
  });
});

describe("BetterAuth session envelope adapter", () => {
  it("supports real session creation, indexed lookup, lists, updates, and revocation", async () => {
    const { rows, database } = fixture();
    const auth = betterAuth({
      baseURL: "http://127.0.0.1:8788",
      secret: "session-test-secret-with-enough-entropy",
      database,
      session: {
        additionalFields: {
          sealedToken: {
            type: "string",
            required: false,
            input: false,
            returned: false,
          },
        },
      },
    });

    const { internalAdapter } = await auth.$context;
    const user = await internalAdapter.createUser({
      name: "Alice",
      email: "alice@example.test",
      emailVerified: true,
    });
    const session = await internalAdapter.createSession(user.id);
    expect(JSON.stringify(rows.session)).not.toContain(session.token);
    expect(
      (await internalAdapter.findSession(session.token))?.session.token,
    ).toBe(session.token);
    const indexed = codec.lookup("better_auth_sessions.token", session.token);
    expect(await internalAdapter.findSession(indexed)).toBeNull();
    expect((await internalAdapter.listSessions(user.id))[0]?.token).toBe(
      session.token,
    );
    expect(
      (await internalAdapter.findSessions([session.token]))[0]?.session.token,
    ).toBe(session.token);
    const update = await internalAdapter.updateSession(session.token, {
      expiresAt: new Date(Date.now() + 60_000),
    });
    expect(update?.token).toBe(session.token);
    await internalAdapter.deleteSession(session.token);
    expect(await internalAdapter.findSession(session.token)).toBeNull();
    const fresh = await internalAdapter.createSession(user.id);
    await internalAdapter.deleteSessions([fresh.token]);
    expect(await internalAdapter.listSessions(user.id)).toEqual([]);
  });
});
