/** @vitest-environment jsdom */
import { packSeams } from "@opensesame/app-core/lib/type-packs/installer.js";
import {
  getPackSnapshot,
  isBusy,
  resetPackStateForTests,
  statusOf,
  subscribePackState,
} from "@opensesame/app-core/lib/type-packs/state.js";
import { dropPack, packEntries } from "@opensesame/vault-item-types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  expectLifecycle,
  runtimeOf,
  testRuntimeImport,
} from "../runtime-test-kit.js";
import { createTestContext } from "../test-context.js";

const original = { ...packSeams };

beforeEach(() => {
  // Packs arrive on demand: the suite starts with every one of them off.
  for (const entry of packEntries()) dropPack(entry.id);
  resetPackStateForTests();
});

function packsIdle() {
  return new Promise<void>((resolve) => {
    const check = () => {
      if (getPackSnapshot().pending !== 0) return;
      stop();
      resolve();
    };
    const stop = subscribePackState(check);
    check();
  });
}

let release: (() => void) | undefined;
afterEach(async () => {
  release?.();
  release = undefined;
  Object.assign(packSeams, original);
  await packsIdle();
});

describe("vault.derived-records runtime", () => {
  const getRuntime = testRuntimeImport(
    "vault.derived-records",
    () => import("./runtime.js"),
  );

  it("registers the sixteen everyday kinds and nothing else (LOAD-09)", async () => {
    await expectLifecycle(runtimeOf(getRuntime()), {
      capability: "vault.derived-records",
      kinds: ["item-kind"],
      count: 16,
    });
  });

  it("registers the kinds before any definition has arrived", async () => {
    // Hold even cached definitions until teardown, then let the shared queue drain.
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    packSeams.fetchText = async (id) => {
      await held;
      return original.fetchText(id);
    };
    packSeams.yieldToMain = () => held;
    const t = createTestContext();
    const handle = await getRuntime().capabilityRuntime.activate(t.ctx);
    const kinds = t.entries("item-kind");
    expect(kinds).toHaveLength(16);
    const named = Object.fromEntries(
      kinds.map((k) => [k.kind, [k.label, k.segment, k.order]]),
    );
    expect(named["api-key"]).toBeUndefined();
    expect(named["ssh-key"]).toBeUndefined();
    expect(named.account).toEqual(["Account", "accounts", 0]);
    expect(named.card).toEqual(["Card", "cards", 30]);
    expect(named.note).toEqual(["Secure note", "notes", 60]);
    expect(named.wifi?.[1]).toBe("wi-fi-networks");
    await handle.dispose();
  });

  it("queues the definitions behind the kinds, as a document's need and not a choice", async () => {
    const yielded = vi.fn(() => Promise.resolve());
    packSeams.yieldToMain = yielded;
    const t = createTestContext();
    const handle = await getRuntime().capabilityRuntime.activate(t.ctx);
    expect(getPackSnapshot().pending).toBeGreaterThan(0);
    expect(isBusy(statusOf("account").phase)).toBe(true);
    await packsIdle();
    expect(getPackSnapshot().pending).toBe(0);
    expect(statusOf("account").phase).toBe("on");
    expect(statusOf("wifi").phase).toBe("on");
    for (const entry of packEntries()) {
      if (entry.categories.includes("developer"))
        expect(statusOf(entry.id).phase, entry.id).toBe("off");
    }
    await handle.dispose();
  });
});
