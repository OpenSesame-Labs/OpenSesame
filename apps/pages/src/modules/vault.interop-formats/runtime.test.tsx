/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  expectLifecycle,
  runtimeOf,
  testRuntimeImport,
} from "../runtime-test-kit.js";
import { createTestContext } from "../test-context.js";

describe("vault.interop-formats runtime", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const getRuntime = testRuntimeImport(
    "vault.interop-formats",
    () => import("./runtime.js"),
  );

  it("registers its Import and type Export keys and disposes them (LOAD-09)", async () => {
    await expectLifecycle(runtimeOf(getRuntime()), {
      capability: "vault.interop-formats",
      kinds: ["vault-command"],
      count: 2,
    });
  });

  it("puts Import beside the vault's name and a type's Import and Export in its list, and revokes them on dispose", async () => {
    const t = createTestContext();
    const handle = await getRuntime().capabilityRuntime.activate(t.ctx);
    const records = t.registered.filter(
      (entry) => entry.kind === "vault-command",
    );
    expect(records.map((record) => record.entry)).toEqual([
      getRuntime().IMPORT_COMMAND,
      getRuntime().TYPE_EXPORT_COMMAND,
    ]);
    expect(getRuntime().IMPORT_COMMAND).toMatchObject({
      id: "import",
      order: 10,
    });
    expect(getRuntime().IMPORT_COMMAND.Command).toBeDefined();
    expect(getRuntime().IMPORT_COMMAND.TypeCommand).toBeDefined();
    // The whole vault's Export is the encrypted backup, never this one.
    expect(getRuntime().TYPE_EXPORT_COMMAND.Command).toBeUndefined();
    expect(getRuntime().TYPE_EXPORT_COMMAND.TypeCommand).toBeDefined();
    // The keys read nothing until a file is picked: activating fetched none.
    expect(t.egressCalls).toEqual([]);
    await handle.dispose();
    expect(t.liveKinds()).not.toContain("vault-command");
    for (const record of records) expect(record.revokeCalls).toBe(1);
  });

  it("draws no Settings panel: the Formats and Sealed store rows are gone", async () => {
    const t = createTestContext();
    const handle = await getRuntime().capabilityRuntime.activate(t.ctx);
    expect(
      t.registered.filter((entry) => entry.kind === "settings-panel"),
    ).toEqual([]);
    // Nothing is fetched and no Wasm is pulled by activating: KDBX and
    // Argon2 are import()ed from `parse()`, not from the module graph.
    expect(t.egressCalls).toEqual([]);
    await handle.dispose();
  });
});
