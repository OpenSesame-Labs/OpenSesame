import { createItem, manualPassword } from "@opensesame/vault-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shareReachSeams } from "../local-share-reach.js";
import { updateLocalAccountPasswordMethod } from "./account-password-write.js";
import { stampedEdit } from "./body-edits.js";
import { writeItem } from "./item-path.js";
import { comparePrivatePassword } from "./password-workflows.js";
import {
  openWorkflowVault,
  readBody,
  sealedBody,
  testAccount,
} from "./password-workflows.test-support.js";
import { vaultStore } from "./store.js";

beforeEach(() => {
  vi.spyOn(shareReachSeams, "resolveCurrentAccessRole").mockResolvedValue(
    "operator",
  );
  vi.spyOn(shareReachSeams, "canAccess").mockReturnValue(true);
});
afterEach(() => vi.restoreAllMocks());

function fixture() {
  const original = testAccount("Account", "ORIGINAL_PRIVATE");
  original.methods.push({
    id: "api",
    type: "api-key",
    key: "API_PRIVATE",
    header: "X-API-Key",
  });
  const state = openWorkflowVault([original]);
  const password = original.methods[0];
  if (password?.type !== "password")
    throw new Error("Missing fixture password");
  const next = manualPassword(
    password.id,
    "NEXT_PRIVATE",
    new Date().toISOString(),
  );
  const write = () =>
    updateLocalAccountPasswordMethod("personal", original, next);
  return { original, state, next, write };
}

describe("account authoritative password write", () => {
  it.each([
    [
      "does not resurrect an account withdrawn before a private prompt completes",
      "before",
      "withdrawn",
    ],
    [
      "rejects account withdrawal during the write permission check",
      "during",
      "withdrawn",
    ],
    [
      "rejects concurrent unrelated method changes rather than overwriting them",
      "edit",
      "changed",
    ],
  ])("%s", async (_, change, message) => {
    const { original, state, write } = fixture();
    if (change === "during") {
      vi.mocked(
        shareReachSeams.resolveCurrentAccessRole,
      ).mockImplementationOnce(async () => {
        state.items = [];
        return "operator";
      });
    } else {
      state.items =
        change === "edit" ? [{ ...original, notes: "Concurrent update" }] : [];
    }
    await expect(write()).rejects.toThrow(message);
    expect(vaultStore.saveItem).not.toHaveBeenCalled();
  });
  it("saves once and preserves every unrelated account field and method", async () => {
    const { original, state, next, write } = fixture();
    await write();
    expect(vaultStore.saveItem).toHaveBeenCalledTimes(1);
    expect(state.items[0]).toEqual({
      ...original,
      updatedAt: expect.any(String),
      // The method's clock is its credential's (ADR 0179).
      fieldTimes: {},
      methods: [next, original.methods[1]],
    });
  });
  it("accepts canonical-equivalent account and persisted readback property order", async () => {
    const { original, state, write } = fixture();
    const { methods: originalMethods, ...originalProperties } = original;
    state.items = [{ methods: originalMethods, ...originalProperties }];
    vi.mocked(vaultStore.saveItem).mockImplementationOnce(async (item) => {
      if (item.kind !== "account") throw new Error("Expected account");
      const body = sealedBody(state.items);
      stampedEdit((draft) => writeItem(draft, item))(body);
      const persisted = readBody(body)[0];
      if (persisted?.kind !== "account")
        throw new Error("Expected persisted account");
      const { methods: persistedMethods, ...persistedProperties } = persisted;
      state.items = [{ methods: persistedMethods, ...persistedProperties }];
    });
    await expect(write()).resolves.toBeUndefined();
    expect(vaultStore.saveItem).toHaveBeenCalledTimes(1);
  });
  it("suppresses private write failures without retrying", async () => {
    const { write } = fixture();
    vi.mocked(vaultStore.saveItem).mockRejectedValue(new Error("NEXT_PRIVATE"));
    await expect(write()).rejects.toThrow("details suppressed");
    expect(vaultStore.saveItem).toHaveBeenCalledTimes(1);
  });
});

function persistedFixture() {
  const account = testAccount("Stamped account", "ORIGINAL_PRIVATE");
  account.fieldTimes = { notes: "2000-01-01T00:00:00.000Z" };
  const other = createItem("note", "Other device clock");
  other.updatedAt = "2099-01-01T00:00:00.000Z";
  const body = sealedBody([account, other]);
  const state = openWorkflowVault(readBody(body));
  vi.mocked(vaultStore.saveItem).mockImplementation(async (item) => {
    stampedEdit((draft) => writeItem(draft, item))(body);
    state.items = readBody(body);
  });
  return { account, body, state };
}
it("verifies actual stamped password writes while preserving sibling values and existing field clocks", async () => {
  const { account, body } = persistedFixture();
  await expect(
    comparePrivatePassword(account.id, "NEW_PRIVATE", true),
  ).resolves.toMatchObject({ verified: true });
  const saved = body.items.find((item) => item.id === account.id);
  // The password's clock is its credential's, not the account's (ADR 0179).
  expect(saved?.fieldTimes).toEqual({ notes: account.fieldTimes?.notes });
  const held = body.items.find((item) => item.id === account.methods[0]?.id);
  expect(held?.updatedAt).toBe(saved?.updatedAt);
  expect(saved?.updatedAt).toBe("2099-01-01T00:00:00.001Z");
  expect(vaultStore.saveItem).toHaveBeenCalledTimes(1);
});
it("verifies the human account action through the same authoritative stamped write boundary", async () => {
  const { account } = persistedFixture();
  const method = account.methods[0];
  if (method?.type !== "password") throw new Error("Missing fixture password");
  await expect(
    updateLocalAccountPasswordMethod("personal", account, {
      ...method,
      secret: "NEW_PRIVATE",
    }),
  ).resolves.toBeUndefined();
  expect(vaultStore.saveItem).toHaveBeenCalledTimes(1);
});
it.each(["unexpected clock", "unchanged clock", "password content"])(
  "rejects %s tampering after the authoritative stamp without retry",
  async (tamper) => {
    const { account, body, state } = persistedFixture();
    vi.mocked(vaultStore.saveItem).mockImplementationOnce(async (item) => {
      stampedEdit((draft) => writeItem(draft, item))(body);
      const saved = body.items.find((entry) => entry.id === account.id);
      if (saved?.kind !== "account")
        throw new Error("Missing saved fixture account");
      if (tamper === "unexpected clock")
        saved.fieldTimes = { ...saved.fieldTimes, unexpected: saved.updatedAt };
      if (tamper === "unchanged clock")
        saved.fieldTimes = { ...saved.fieldTimes, notes: saved.updatedAt };
      if (tamper === "password content") {
        const held = body.items.find((entry) => entry.kind === "credential");
        if (held?.kind !== "credential" || held.method.type !== "password")
          throw new Error("Missing fixture credential");
        held.method = { ...held.method, secret: "CORRUPTED_PRIVATE" };
      }
      state.items = readBody(body);
    });
    await expect(
      comparePrivatePassword(account.id, "NEW_PRIVATE", true),
    ).rejects.toThrow("unverified");
    expect(vaultStore.saveItem).toHaveBeenCalledTimes(1);
  },
);
