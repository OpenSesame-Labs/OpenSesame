import { beforeEach, describe, expect, it, vi } from "vitest";
import { kvDelete } from "../kv.js";
import { sealTestVault } from "../vault/passkey.test-support.js";
import {
  ATTEMPTS_KEY,
  PREFS_CONFIG_PATH,
  PREFS_SOURCE_CONFIG_PATH,
  VaultStore,
} from "../vault/store.js";
import { LEGACY_PREFS_KEY } from "../vault/tomb-migration.js";
import {
  BODY_PATH,
  HEADER_PATH,
  INDEX_PATH,
  MIGRATION_MARKER_PATH,
  PERSONAL_TOMB,
  readFile,
  tombFileKey,
  vfsFlush,
} from "../vfs.js";
import { PREFS as defaults } from "./adv-fixtures.js";
import type { CoupledRecord } from "./cas.js";
import {
  applySourceEdit,
  createDraft,
  draftMatchesScope,
  undoDraft,
} from "./draft.js";
import { type PrefsPorts, commitPrefsSource } from "./prefs-adapter.js";
import { commitPrefsCoupled } from "./prefs-coupled.js";
import {
  parsePrefsSource,
  prefsToYaml,
  validatePrefsDocument,
} from "./prefs-document.js";
import { patchYamlTopLevel } from "./yaml-patch.js";

const prefs = { ...defaults, prefsRevision: 2 };

describe("prefs document", () => {
  it("accepts a custom idle timeout that is not a select option", () => {
    const parsed = parsePrefsSource(
      "theme: dark\nautoLockMinutes: 7\nlockOnHide: false\nsignOutOnLock: false\nclipboardClearSeconds: 30\n",
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value.autoLockMinutes).toBe(7);
  });

  it("refuses prefsRevision and prototype-like keys", () => {
    for (const [key, value] of [
      ["prefsRevision", 99],
      ["legacyIdentityNoticeSeen", true],
    ] as const) {
      expect(
        validatePrefsDocument({ theme: "dark", [key]: value }).ok,
        key,
      ).toBe(false);
      expect(parsePrefsSource(`theme: dark\n${key}: ${value}\n`).ok, key).toBe(
        false,
      );
    }
  });

  it("keeps exact source when serializing then leaving the mapping alone", () => {
    const yaml = prefsToYaml(prefs);
    const parsed = parsePrefsSource(yaml);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(prefsToYaml(parsed.value)).toBe(yaml);
  });

  it("keeps invalid source as the draft text rather than substituting defaults", () => {
    const invalid = draft("theme: [");
    expect(parsePrefsSource(invalid.currentSource).ok).toBe(false);
    expect(invalid.currentSource).toBe("theme: [");
  });

  it("does not treat empty or newer-schema documents as current defaults", () => {
    expect(parsePrefsSource("")).toMatchObject({
      ok: false,
      diagnostics: [{ code: "empty" }],
    });
    const newer = parsePrefsSource(
      "schemaVersion: 99\ntheme: dark\nautoLockMinutes: 0\nlockOnHide: false\nsignOutOnLock: false\nclipboardClearSeconds: 30\n",
    );
    expect(newer).toMatchObject({
      ok: false,
      diagnostics: expect.arrayContaining([
        expect.objectContaining({ code: "unsupported_version" }),
      ]),
    });
  });
});

function draft(source: string, revisionToken = "1", actorKey = "actor-a") {
  return createDraft({
    resourceKey: "client_local:vault:prefs",
    revisionToken,
    source,
    actorKey,
    scopeKey: "tomb:personal",
  });
}

const SOURCE = `# note
theme: system
autoLockMinutes: 0
`;

describe("draft lifecycle", () => {
  it("preserves comments through a visual field patch and undo", () => {
    const original = draft(SOURCE);
    const { currentSource } = original;
    const patched = patchYamlTopLevel(currentSource, "autoLockMinutes", 7);
    const edited = applySourceEdit(original, patched, []);
    expect(edited.currentSource).toContain("# note");
    expect(edited.currentSource).toContain("autoLockMinutes: 7");
    const undone = undoDraft(edited);
    expect(undone.currentSource).toBe(SOURCE);
  });

  it("refuses to apply a draft into another tomb or resource", () => {
    const original = draft(SOURCE);
    const { actorKey, scopeKey, resourceKey } = original;
    for (const [actor, scope, key] of [
      [actorKey, "tomb:other", resourceKey],
      ["actor-b", scopeKey, resourceKey],
      [actorKey, scopeKey, "client_local:vault:other"],
    ] as const) {
      expect(draftMatchesScope(original, actor, scope, key)).toBe(false);
    }
  });
});

async function quota(): Promise<never> {
  throw new Error("quota");
}

describe("commitPrefsSource", () => {
  const dark = prefsToYaml({ ...prefs, theme: "dark" });
  function fixture(revision = "rev-1") {
    const stored: ReturnType<PrefsPorts["readPrefs"]> = { ...prefs };
    const write = vi.fn<PrefsPorts["writeSemantic"]>(async (next) => {
      Object.assign(stored, next);
    });
    const save = (source = dark, writeSource?: PrefsPorts["writeSource"]) =>
      commitPrefsSource(
        {
          readPrefs: () => stored,
          tomb: () => "personal",
          revisionToken: () => revision,
          writeSemantic: write,
          writeSource,
        },
        { source, baseRevision: "rev-1" },
      );
    return { stored, save, write };
  }

  it("reports durable success only after the write resolves", async () => {
    const { save, stored } = fixture();
    const changes = { theme: "dark" as const, autoLockMinutes: 7 };
    const result = await save(prefsToYaml({ ...prefs, ...changes }));
    expect(result.status).toBe("applied_durable");
    expect(stored).toMatchObject(changes);
  });

  it("does not claim a durable save when persistence throws", async () => {
    const { save, stored, write } = fixture();
    write.mockImplementation(quota);
    const result = await save();
    expect(result.status).toBe("refused");
    expect(result.message).toContain("quota");
    expect(stored.theme).toBe("system");
  });

  it("returns a conflict when the base revision is stale", async () => {
    const { write, save } = fixture("rev-2");
    expect((await save()).status).toBe("conflict");
    expect(write).not.toHaveBeenCalled();
  });

  it("does not treat a comment-only save as a semantic prefs write", async () => {
    const { write, save } = fixture();
    const result = await save(`${prefsToYaml(prefs)}# note\n`, async () => {});
    expect(result.status).toBe("applied_durable");
    expect(write).not.toHaveBeenCalled();
    expect(result.message).toContain("not changed");
  });
});

describe("commitPrefsCoupled", () => {
  it("uses CAS so a failed semantic write is not durable", async () => {
    const source = prefsToYaml(defaults);
    const record: CoupledRecord = {
      resourceKey: "client_local:vault:prefs",
      semanticRevision: "r1",
      sourceRevision: "r1",
      source,
      semantic: defaults,
      orphanSource: null,
      generation: 0,
    };
    const result = await commitPrefsCoupled({
      record,
      draft: draft(source, "r1", "a"),
      source: prefsToYaml({ ...defaults, theme: "dark" }),
      actorKey: "a",
      scopeKey: "tomb:personal",
      writeSource: async () => undefined,
      writeSemantic: quota,
    });
    expect(result.status).toBe("refused");
    expect(record.semantic).toEqual(defaults);
    expect(record.orphanSource).toContain("theme: dark");
  });
});

describe("durable prefs commit through VaultStore/VFS", () => {
  beforeEach(async () => {
    await vfsFlush();
    kvDelete(ATTEMPTS_KEY);
    kvDelete(LEGACY_PREFS_KEY);
    for (const path of [
      HEADER_PATH,
      BODY_PATH,
      PREFS_CONFIG_PATH,
      PREFS_SOURCE_CONFIG_PATH,
      MIGRATION_MARKER_PATH,
      INDEX_PATH,
    ])
      kvDelete(tombFileKey(PERSONAL_TOMB, path));
  });
  it("Save writes JSON and YAML sidecar; comments survive lock/unlock", async () => {
    const store = new VaultStore();
    await sealTestVault(store);
    const comment =
      "# keep this comment; autoLockMinutes 7 is a supported custom value\n";
    const source = `${comment}${prefsToYaml({ ...defaults, theme: "dark", autoLockMinutes: 7 })}`;
    const result = await commitPrefsSource(
      {
        readPrefs: () => store.getSnapshot().prefs,
        tomb: () => store.activeTomb(),
        revisionToken: () =>
          String(store.getSnapshot().prefs.prefsRevision ?? 0),
        writeSemantic: (next) => store.commitPrefs(next),
        writeSource: (yaml) => store.writePrefsSource(yaml),
        readSource: () => store.readPrefsSource(),
      },
      {
        source,
        baseRevision: String(store.getSnapshot().prefs.prefsRevision ?? 0),
      },
    );
    expect(result.status).toBe("applied_durable");
    const sealed = await readFile(store.activeTomb(), PREFS_CONFIG_PATH);
    expect(JSON.parse(new TextDecoder().decode(sealed)).autoLockMinutes).toBe(
      7,
    );
    const sidecar = await store.readPrefsSource();
    expect(sidecar).toContain("keep this comment");
    expect(sidecar).toContain("autoLockMinutes: 7");

    store.lock();
    const reopened = new VaultStore();
    await reopened.unlockWithPasskey();
    expect(reopened.getSnapshot().prefs.theme).toBe("dark");
    expect(reopened.getSnapshot().prefs.autoLockMinutes).toBe(7);
    expect(await reopened.readPrefsSource()).toContain("keep this comment");
  });

  it("does not claim durable success when the sealed write fails", async () => {
    const store = new VaultStore();
    const result = await commitPrefsSource(
      {
        readPrefs: () => store.getSnapshot().prefs,
        tomb: () => store.activeTomb(),
        revisionToken: () => "0",
        writeSemantic: (next) => store.commitPrefs(next),
      },
      {
        source: prefsToYaml({ ...defaults, theme: "dark" }),
        baseRevision: "0",
      },
    );
    expect(result.status).toBe("refused");
    expect(result.message).toMatch(/Unlock|stored|lock/i);
    expect(store.getSnapshot().prefs.theme).toBe("system");
  });
});
