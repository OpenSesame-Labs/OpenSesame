import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configureHost } from "@opensesame/app-core/host.js";
import { PasswordSealRefused } from "@opensesame/app-core/lib/vault/password-seal-refusal.js";
import type { VaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { type VaultItem, parseTotp, totpCode } from "@opensesame/vault-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readLocalReference } from "./parity-local.js";
import { parseArgs } from "./parse.js";
import { runCli } from "./run.js";
import { createAvailableCliVaultHost } from "./vault-host.js";
import { releaseVaultKv, useVaultKv } from "./vault-kv.js";
import { installCliPasskeyCeremony } from "./vault-passkey.test-support.js";
import { readVaultTree } from "./vault-tree.test-support.js";
import { ensureVault } from "./vault-unlock.js";

interface ItemRun {
  readPassword?: (prompt: string) => Promise<string>;
  writeClipboard?: (text: string) => Promise<void>;
  createShare?: (input: {
    name: string;
    payload: { kind: "text"; name: string; text: string };
  }) => Promise<{ link: string; userCode: string; record: VaultItem }>;
}

const CANARY = "canary-secret-value-9f3a";
const ROTATED = "canary-secret-value-rotated";

function prompts(values: string[]) {
  return async (prompt: string) => {
    if (/master password/i.test(prompt)) {
      throw new Error(`vault seal prompt: ${prompt}`);
    }
    const next = values.shift();
    if (next === undefined) throw new Error(`unexpected prompt: ${prompt}`);
    return next;
  };
}

async function run(argv: string[], stateDir: string, extra: ItemRun = {}) {
  let out = "";
  let err = "";
  const stdout = vi
    .spyOn(process.stdout, "write")
    .mockImplementation((chunk) => {
      out += String(chunk);
      return true;
    });
  const stderr = vi
    .spyOn(process.stderr, "write")
    .mockImplementation((chunk) => {
      err += String(chunk);
      return true;
    });
  try {
    const code = await runCli(argv, { stateDir, ...extra });
    return { code, out, err };
  } finally {
    stdout.mockRestore();
    stderr.mockRestore();
  }
}

describe("opensesame-id vault item commands", () => {
  let stateDir = "";
  let restoreCeremony: (() => void) | undefined;
  const previousStateDir = process.env.OPENSESAME_STATE_DIR;

  beforeEach(() => {
    restoreCeremony = installCliPasskeyCeremony();
  });

  afterEach(async () => {
    restoreCeremony?.();
    restoreCeremony = undefined;
    if (previousStateDir === undefined) delete process.env.OPENSESAME_STATE_DIR;
    else process.env.OPENSESAME_STATE_DIR = previousStateDir;
    await releaseVaultKv();
    if (stateDir) await rm(stateDir, { recursive: true, force: true });
    stateDir = "";
  });

  it("parses edit as set and refuses an unknown kind", () => {
    expect(parseArgs(["vault", "edit", "Deploy", "--name", "Next"]).name).toBe(
      "vault-set",
    );
    expect(() => parseArgs(["vault", "new", "drop", "--name", "x"])).toThrow(
      /account, secret, note, or card/,
    );
  });

  it("accepts the legacy login kind as an account", () => {
    for (const word of ["login", "account"]) {
      expect(parseArgs(["vault", "new", word, "--name", "Mail"])).toMatchObject(
        { name: "vault-new", kind: "account" },
      );
    }
  });

  it("refuses to create or open the vault with a password", async () => {
    restoreCeremony?.();
    restoreCeremony = undefined;
    stateDir = await mkdtemp(join(tmpdir(), "os-vault-cli-"));
    const readPassword = vi.fn(async () => {
      throw new Error("a password prompt is a vault seal");
    });
    for (const argv of [
      ["vault", "new", "secret", "--name", "Deploy key"],
      ["vault", "new", "login", "--name", "Mail", "--username", "alice"],
    ]) {
      const result = await run(argv, stateDir, { readPassword });
      expect(result.code).toBe(1);
      expect(result.err).toContain("cannot create a passkey");
      expect(result.err).not.toContain("Master password");
      expect(result.out).toBe("");
    }
    for (const argv of [
      ["vault", "list"],
      ["vault", "import", join(stateDir, "export.json")],
      ["vault", "export"],
    ]) {
      const result = await run(argv, stateDir, { readPassword });
      expect(result.code).toBe(1);
      expect(result.err).toContain("There is no vault yet");
      expect(result.err).not.toContain("Master password");
      expect(result.out).toBe("");
    }
    expect(readPassword).not.toHaveBeenCalled();
  });

  it("logs a generated secret, an update, a copy, and a share without the value", async () => {
    stateDir = await mkdtemp(join(tmpdir(), "os-vault-cli-"));
    const created = await run(
      ["vault", "new", "secret", "--name", "Deploy key"],
      stateDir,
      { readPassword: prompts([CANARY]) },
    );
    expect(created.code).toBe(0);
    expect(created.out).toContain("Created secret Deploy key.");
    expect(created.out).not.toContain(CANARY);

    const listed = await run(["vault", "list"], stateDir, {
      readPassword: prompts([]),
    });
    expect(listed.code).toBe(0);
    expect(listed.out).toContain("secret\tDeploy key");
    expect(listed.out).not.toContain(CANARY);

    let copied = "";
    const copy = await run(["vault", "copy", "Deploy key"], stateDir, {
      readPassword: prompts([]),
      writeClipboard: async (text) => {
        copied = text;
      },
    });
    expect(copy.code).toBe(0);
    expect(copy.out).toContain("Copied.");
    expect(copy.out).not.toContain(CANARY);
    expect(copied).toBe(CANARY);

    const updated = await run(
      ["vault", "edit", "Deploy key", "--name", "Deployed", "--secret"],
      stateDir,
      { readPassword: prompts([ROTATED]) },
    );
    expect(updated.code).toBe(0);
    expect(updated.out).toContain("Updated Deployed.");
    expect(updated.out).not.toContain(ROTATED);

    const shared = await run(["vault", "share", "Deployed"], stateDir, {
      readPassword: prompts([]),
      createShare: async (input) => {
        expect(input.payload.text).toBe(ROTATED);
        const { createItem } = await import("@opensesame/vault-core");
        const record = createItem("drop", input.name);
        record.claimId = "claim-1";
        record.bearerToken = "bearer-1";
        record.expiresAt = "2026-10-02T00:00:00.000Z";
        return {
          link: "https://example.test/claim#fragment",
          userCode: "ABCD-EFGH",
          record,
        };
      },
    });
    expect(shared.code).toBe(0);
    expect(shared.out).toContain("https://example.test/claim#fragment");
    expect(shared.out).toContain("ABCD-EFGH");
    expect(shared.out).not.toContain(ROTATED);
  });

  it("creates an account from the legacy login kind and lists it as account", async () => {
    stateDir = await mkdtemp(join(tmpdir(), "os-vault-cli-"));
    const created = await run(
      ["vault", "new", "login", "--name", "Mail", "--username", "alice"],
      stateDir,
      { readPassword: prompts([CANARY]) },
    );
    expect(created.code).toBe(0);
    expect(created.out).toContain("Created account Mail.");
    expect(created.out).not.toContain(CANARY);
    const listed = await run(["vault", "list"], stateDir, {
      readPassword: prompts([]),
    });
    expect(listed.out).toContain("account\tMail");
    expect(listed.out).not.toContain(CANARY);
    let copied = "";
    const copy = await run(["vault", "copy", "Mail"], stateDir, {
      readPassword: prompts([]),
      writeClipboard: async (text) => {
        copied = text;
      },
    });
    expect(copy.code).toBe(0);
    expect(copied).toBe(CANARY);
  });

  it("lists --json item names as they were written, even secret-shaped ones", async () => {
    stateDir = await mkdtemp(join(tmpdir(), "os-vault-cli-"));
    const name = "GitHub token: work";
    expect(
      (
        await run(["vault", "new", "secret", "--name", name], stateDir, {
          readPassword: prompts([CANARY]),
        })
      ).code,
    ).toBe(0);
    const listed = await run(["vault", "list", "--json"], stateDir, {
      readPassword: prompts([]),
    });
    expect(listed.code).toBe(0);
    expect(JSON.parse(listed.out).items[0].name).toBe(name);
    expect(listed.out).not.toContain(CANARY);
  });

  it("exports ciphertext and does not import it with a password", async () => {
    stateDir = await mkdtemp(join(tmpdir(), "os-vault-cli-"));
    const other = await mkdtemp(join(tmpdir(), "os-vault-cli-"));
    try {
      expect(
        (
          await run(
            ["vault", "new", "secret", "--name", "Deploy key"],
            stateDir,
            { readPassword: prompts([CANARY]) },
          )
        ).code,
      ).toBe(0);
      await releaseVaultKv();
      const reopened = await run(["vault", "list"], stateDir, {
        readPassword: prompts([]),
      });
      expect({ code: reopened.code, err: reopened.err }).toEqual({
        code: 0,
        err: "",
      });
      expect(reopened.out).toContain("Deploy key");
      expect(reopened.out).not.toContain(CANARY);
      const stored = await readVaultTree(stateDir);
      expect(stored).not.toContain(CANARY);
      const files = await readdir(join(stateDir, "vault/personal/secrets"));
      expect(files).toHaveLength(1);
      expect(files[0]).toMatch(/^Deploy-key~v[0-9a-f]{32}\.secret\.json$/);

      const out = join(stateDir, "export.json");
      const exported = await run(["vault", "export", "--out", out], stateDir, {
        readPassword: prompts([]),
      });
      expect(exported.code).toBe(0);
      const sealed = await readFile(out, "utf8");
      expect(sealed).not.toContain(CANARY);
      expect(JSON.parse(sealed).header.unlocks.passkey).toBeTruthy();
      expect(JSON.parse(sealed).header.wrap).toBeUndefined();

      expect(
        (
          await run(["vault", "new", "note", "--name", "Scratch"], other, {
            readPassword: prompts(["note body"]),
          })
        ).code,
      ).toBe(0);
      const imported = await run(["vault", "import", out], other, {
        readPassword: prompts(["not-a-vault-seal"]),
      });
      expect(imported.code).toBe(1);
      expect(imported.err).toContain("opens with its passkey");
      expect(imported.out).not.toContain(CANARY);
      const listed = await run(["vault", "list"], other, {
        readPassword: prompts([]),
      });
      expect(listed.out).toContain("Scratch");
      expect(listed.out).not.toContain("Deploy key");
      expect(listed.out).not.toContain(CANARY);
    } finally {
      await rm(other, { recursive: true, force: true });
    }
  });

  it("reads an os:// field from an already-unlocked passkey session", async () => {
    stateDir = await mkdtemp(join(tmpdir(), "os-vault-cli-"));
    process.env.OPENSESAME_STATE_DIR = stateDir;
    const created = await run(
      ["vault", "new", "secret", "--name", "Deploy key"],
      stateDir,
      { readPassword: prompts([CANARY]) },
    );
    expect(created.code).toBe(0);
    const listed = await run(["vault", "list"], stateDir, {
      readPassword: prompts([]),
    });
    const id = listed.out.trim().split("\t")[0] ?? "";
    expect(id).not.toBe("");

    await expect(
      readLocalReference(`os://personal/${encodeURIComponent(id)}/value`),
    ).rejects.toBeInstanceOf(PasswordSealRefused);

    const { vaultStore } = await import(
      "@opensesame/app-core/lib/vault/store.js"
    );
    vaultStore.rehydrate();
    await vaultStore.unlockWithPasskey();
    const tomb = vaultStore.getSnapshot().tomb;
    const value = await readLocalReference(
      `os://${encodeURIComponent(tomb)}/${encodeURIComponent(id)}/value`,
    );
    expect(value).toBe(CANARY);
    expect(vaultStore.getSnapshot().status).toBe("unlocked");
    expect(vaultStore.getSnapshot().awaitingSecondStep).toBe(false);
  });

  it("refuses a password wrap instead of unsealing it", async () => {
    const unlock = vi.fn();
    const unlockWithPin = vi.fn();
    const store = {
      getSnapshot: () => ({
        status: "locked",
        awaitingSecondStep: false,
        header: { wrap: { ivB64: "aa", ctB64: "bb" }, kdf: { name: "PBKDF2" } },
      }),
      unlock,
      unlockWithPin,
      unlockWithPasskey: vi.fn(),
      createWithPasskey: vi.fn(),
    };
    await expect(
      ensureVault(store as unknown as VaultStore),
    ).rejects.toBeInstanceOf(PasswordSealRefused);
    expect(unlock).not.toHaveBeenCalled();
    expect(unlockWithPin).not.toHaveBeenCalled();
  });

  it("does not treat a parked second step as an open vault", async () => {
    let awaiting = true;
    let confirmed = false;
    const unlockWithPasskey = vi.fn();
    const store = {
      getSnapshot: () => ({
        status: "unlocked",
        awaitingSecondStep: awaiting,
        header: { unlocks: { totp: { digits: 6 }, passkey: {} } },
      }),
      confirmTotp: async (code: string) => {
        expect(code).toBe("123456");
        confirmed = true;
        awaiting = false;
      },
      unlockWithPasskey,
      createWithPasskey: vi.fn(),
    };
    await ensureVault(store as unknown as VaultStore, {
      readCode: async () => "123456",
    });
    expect(confirmed).toBe(true);
    expect(awaiting).toBe(false);
    expect(unlockWithPasskey).not.toHaveBeenCalled();
  });

  it("asks for the authenticator code after the passkey parks the key", async () => {
    stateDir = await mkdtemp(join(tmpdir(), "os-vault-cli-"));
    await useVaultKv(stateDir);
    configureHost(await createAvailableCliVaultHost(stateDir));
    const { vaultStore } = await import(
      "@opensesame/app-core/lib/vault/store.js"
    );
    vaultStore.lock();
    vaultStore.rehydrate();
    await vaultStore.createWithPasskey();
    const uri = await vaultStore.beginTotpEnrollment();
    const secret = new URL(uri).searchParams.get("secret") ?? "";
    await vaultStore.confirmTotpEnrollment(await totpCode(parseTotp(secret)));
    const selfId = vaultStore.getSnapshot().header?.unlocks?.totp?.selfItemId;
    if (!selfId) throw new Error("the authenticator did not register itself");
    await vaultStore.trashItem(selfId);
    vaultStore.lock();

    let prompted = "";
    await ensureVault(vaultStore, {
      readCode: async (prompt) => {
        prompted = prompt;
        return totpCode(parseTotp(secret));
      },
    });
    expect(prompted).toBe("Authenticator code: ");
    expect(vaultStore.getSnapshot().status).toBe("unlocked");
    expect(vaultStore.getSnapshot().awaitingSecondStep).toBe(false);
  });
});
