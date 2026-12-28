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
    handoff: async () => "authenticator" as const,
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
