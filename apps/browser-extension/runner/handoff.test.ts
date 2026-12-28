import { afterEach, expect, it, vi } from "vitest";
import { awaitAccount } from "./handoff";

afterEach(() => {
  vi.useRealTimers();
});
it("hands off once and requires stable evidence after user verification", async () => {
  vi.useFakeTimers();
  const focusForUser = vi.fn();
  let reads = 0;
  const pages = {
    account: async () => ++reads === 2 || reads >= 4,
    handoff: async () => "verification" as const,
    focusForUser,
  };
  const result = awaitAccount(
    pages,
    "https://account.test/",
    "user",
    async () => true,
  );
  await vi.advanceTimersByTimeAsync(3000);
  expect(await result).toBe(true);
  expect(reads).toBe(5);
  expect(focusForUser).toHaveBeenCalledTimes(1);
});
it("stops on revoked authority during handoff", async () => {
  vi.useFakeTimers();
  const pages = {
    account: async () => false,
    handoff: async () => "verification" as const,
  };
  const result = awaitAccount(
    pages,
    "https://account.test/",
    "user",
    async () => false,
  );
  await vi.advanceTimersByTimeAsync(200);
  expect(await result).toBe(false);
});

it.each(["provider", "authenticator"] as const)(
  "rejects a %s even if the account subsequently appears",
  async (kind) => {
    vi.useFakeTimers();
    const focusForUser = vi.fn();
    let reads = 0;
    const result = awaitAccount(
      {
        account: async () => ++reads > 1,
        handoff: async () => kind,
        focusForUser,
      },
      "https://account.test/",
      "user",
      async () => true,
    );
    await vi.advanceTimersByTimeAsync(1200);
    expect(await result).toBe(false);
    expect(focusForUser).not.toHaveBeenCalled();
  },
);

it("rejects switching to another provider during a second factor", async () => {
  vi.useFakeTimers();
  let reads = 0;
  const result = awaitAccount(
    {
      account: async () => ++reads > 2,
      handoff: async () => (reads === 1 ? "verification" : "provider"),
    },
    "https://account.test/",
    "user",
    async () => true,
  );
  await vi.advanceTimersByTimeAsync(1600);
  expect(await result).toBe(false);
});

it("waits for a slow submitted document without asking the user to sign in again", async () => {
  vi.useFakeTimers();
  const focusForUser = vi.fn();
  const submitted = Date.now();
  const result = awaitAccount(
    {
      account: async () => Date.now() - submitted >= 500,
      handoff: async () => null,
      focusForUser,
    },
    "https://account.test/",
    "user",
    async () => true,
  );
  await vi.advanceTimersByTimeAsync(700);
  expect(await result).toBe(true);
  expect(focusForUser).not.toHaveBeenCalled();
});

it("keeps polling when navigation removes the observed frame", async () => {
  vi.useFakeTimers();
  const focusForUser = vi.fn();
  let reads = 0;
  const result = awaitAccount(
    {
      account: async () => ++reads >= 5,
      handoff: async () => {
        if (reads === 1) throw Error("Frame removed");
        return null;
      },
      focusForUser,
    },
    "https://account.test/",
    "user",
    async () => true,
  );
  await vi.advanceTimersByTimeAsync(700);
  expect(await result).toBe(true);
  expect(reads).toBe(6);
  expect(focusForUser).not.toHaveBeenCalled();
});
it("bounds failed observations when the page remains unavailable", async () => {
  vi.useFakeTimers();
  const result = awaitAccount(
    {
      account: async () => false,
      handoff: async () => {
        throw Error("Frame removed");
      },
    },
    "https://account.test/",
    "user",
    async () => true,
  );
  await vi.advanceTimersByTimeAsync(6500);
  expect(await result).toBe(false);
});
