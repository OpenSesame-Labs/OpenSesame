import { isNumber } from "@opensesame/os-domain";
import { describe, expect, it, vi } from "vitest";
import { createMemoryAdapterConstructor } from "../adapter/memory-adapter.js";
import {
  type OidcAdapter,
  type OidcAdapterConstructor,
  type PostgresOidcStore,
  createPostgresAdapterConstructor,
} from "../adapter/types.js";

// The provider marks these methods optional, but both stores implement them.
function hasRequiredMethods(
  adapter: OidcAdapter,
): adapter is Required<OidcAdapter> {
  return !!(
    adapter.findByUserCode &&
    adapter.findByUid &&
    adapter.consume &&
    adapter.revokeByGrantId
  );
}
function adapterFor(Adapter: OidcAdapterConstructor, model: string) {
  const instance = new Adapter(model);
  if (!hasRequiredMethods(instance)) throw new Error("Incomplete OIDC adapter");
  return instance;
}
const memory = (model: string, Adapter = createMemoryAdapterConstructor()) =>
  adapterFor(Adapter, model);

describe("memory oidc adapter", () => {
  it("round-trips a payload through upsert and find", async () => {
    const sessions = memory("Session");

    expect(await sessions.find("s1")).toBeUndefined();

    await sessions.upsert("s1", { grantId: "g1", uid: "u1" });
    const found = await sessions.find("s1");
    expect(found?.grantId).toBe("g1");
    expect(found?.uid).toBe("u1");
  });

  it("keeps models isolated from each other", async () => {
    const Adapter = createMemoryAdapterConstructor();
    const sessions = memory("Session", Adapter);
    const codes = memory("AuthorizationCode", Adapter);

    await sessions.upsert("shared-id", { uid: "u1" });
    expect(await codes.find("shared-id")).toBeUndefined();
    expect(await sessions.find("shared-id")).toBeDefined();
  });

  it("purges expired entries on read and drops their indexes", async () => {
    const codes = memory("DeviceCode");

    // expiresIn 0 means the entry is already stale by the next read.
    await codes.upsert("d1", { userCode: "CODE-1", grantId: "g9" }, 0);
    expect(await codes.find("d1")).toBeUndefined();
    expect(await codes.findByUserCode("CODE-1")).toBeUndefined();

    // Revoking the grant of an already-purged entry must be a no-op.
    await codes.revokeByGrantId("g9");
  });

  it("keeps entries without a TTL until destroyed", async () => {
    const grants = memory("Grant");

    await grants.upsert("g1", { uid: "u1" });
    expect(await grants.find("g1")).toBeDefined();
  });

  it("finds payloads by userCode and uid", async () => {
    const codes = memory("DeviceCode");

    expect(await codes.findByUserCode("nope")).toBeUndefined();
    expect(await codes.findByUid("nope")).toBeUndefined();

    await codes.upsert("d1", { userCode: "CODE-1", uid: "uid-1" });
    expect((await codes.findByUserCode("CODE-1"))?.uid).toBe("uid-1");
    expect((await codes.findByUid("uid-1"))?.userCode).toBe("CODE-1");
  });

  it("does not leak userCode/uid lookups across models", async () => {
    const Adapter = createMemoryAdapterConstructor();
    const codes = memory("DeviceCode", Adapter);
    const sessions = memory("Session", Adapter);

    await codes.upsert("d1", { userCode: "CODE-1", uid: "uid-1" });
    expect(await sessions.findByUserCode("CODE-1")).toBeUndefined();
    expect(await sessions.findByUid("uid-1")).toBeUndefined();
  });

  it("destroy removes the payload and its indexes", async () => {
    const codes = memory("DeviceCode");

    await codes.upsert("d1", { userCode: "CODE-1", uid: "uid-1" });
    await codes.destroy("d1");

    expect(await codes.find("d1")).toBeUndefined();
    expect(await codes.findByUserCode("CODE-1")).toBeUndefined();
    expect(await codes.findByUid("uid-1")).toBeUndefined();

    // Destroying an unknown id must not throw.
    await codes.destroy("d1");
  });

  it("consume stamps the stored payload", async () => {
    const codes = memory("AuthorizationCode");

    await codes.upsert("c1", {});
    await codes.consume("c1");
    const found = await codes.find("c1");
    expect(isNumber(found?.consumed)).toBe(true);

    // Consuming an unknown id must not throw.
    await codes.consume("missing");
  });

  it("revokeByGrantId destroys every payload in the grant", async () => {
    const Adapter = createMemoryAdapterConstructor();
    const sessions = memory("Session", Adapter);
    const tokens = memory("AccessToken", Adapter);

    await sessions.upsert("s1", { grantId: "g1" });
    await tokens.upsert("t1", { grantId: "g1" });
    await tokens.upsert("t2", { grantId: "g2" });

    await tokens.revokeByGrantId("g1");

    expect(await tokens.find("t1")).toBeUndefined();
    expect(await tokens.find("t2")).toBeDefined();
    // The Session model entry for g1 is removed too (grant-wide revocation).
    expect(await sessions.find("s1")).toBeUndefined();

    // Unknown grant is a no-op.
    await tokens.revokeByGrantId("g-unknown");
    expect(await tokens.find("t2")).toBeDefined();
  });

  it("still revokes remaining grant members after one was destroyed", async () => {
    const tokens = memory("AccessToken");

    await tokens.upsert("t1", { grantId: "g1" });
    await tokens.upsert("t2", { grantId: "g1" });
    await tokens.destroy("t1");

    await tokens.revokeByGrantId("g1");
    expect(await tokens.find("t2")).toBeUndefined();
  });
});

function postgres(model: string) {
  const store = {
    upsert: vi.fn<PostgresOidcStore["upsert"]>(async () => {}),
    find: vi.fn(async () => ({ grantId: "g1" })),
    findByUserCode: vi.fn(async () => undefined),
    findByUid: vi.fn(async () => ({ uid: "u1" })),
    destroy: vi.fn(async () => {}),
    consume: vi.fn(async () => {}),
    revokeByGrantId: vi.fn(async () => {}),
  } satisfies PostgresOidcStore;
  const Adapter = createPostgresAdapterConstructor(store);
  return { store, adapter: adapterFor(Adapter, model) };
}

describe("createPostgresAdapterConstructor", () => {
  it("delegates every adapter method to the store with the model name", async () => {
    const { store, adapter } = postgres("Session");

    for (const [method, id] of [
      ["find", "s1"],
      ["findByUserCode", "code-1"],
      ["findByUid", "uid-1"],
      ["destroy", "s1"],
      ["consume", "s1"],
    ] as const) {
      const result = await adapter[method](id);
      expect(store[method]).toHaveBeenCalledWith("Session", id);
      if (method === "findByUid") expect(result?.uid).toBe("u1");
    }
    await adapter.revokeByGrantId("g1");
    expect(store.revokeByGrantId).toHaveBeenCalledWith("g1");
  });

  it("converts expiresIn seconds to an absolute expiry Date", async () => {
    const { store, adapter } = postgres("AccessToken");

    const before = Date.now();
    await adapter.upsert("t1", { grantId: "g1" }, 60);
    const after = Date.now();

    expect(store.upsert).toHaveBeenCalledTimes(1);
    const call = store.upsert.mock.calls[0];
    if (!call) throw new Error("missing upsert");
    const [model, id, payload, expiresAt] = call;
    expect(model).toBe("AccessToken");
    expect(id).toBe("t1");
    expect(payload).toEqual({ grantId: "g1" });
    expect(expiresAt).toBeInstanceOf(Date);
    if (!(expiresAt instanceof Date)) throw new Error("missing expiry");
    const ms = expiresAt.getTime();
    expect(ms).toBeGreaterThanOrEqual(before + 60_000);
    expect(ms).toBeLessThanOrEqual(after + 60_000);
  });

  it("passes a null expiry when expiresIn is omitted", async () => {
    const { store, adapter } = postgres("Grant");

    await adapter.upsert("g1", {});
    expect(store.upsert).toHaveBeenCalledWith("Grant", "g1", {}, null);
  });
});
