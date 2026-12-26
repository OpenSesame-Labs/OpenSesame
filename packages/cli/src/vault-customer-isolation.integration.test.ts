import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readVaultFile } from "@opensesame/vault-core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runCli } from "./run.js";
import { releaseVaultKv } from "./vault-kv.js";
import { installCliPasskeyCeremony } from "./vault-passkey.test-support.js";
import { readVaultTree } from "./vault-tree.test-support.js";

async function run(argv: string[], stateDir: string, answers: string[]) {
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
    const code = await runCli(argv, {
      stateDir,
      readPassword: async (prompt) => {
        if (/master password/i.test(prompt)) {
          throw new Error(`vault seal prompt: ${prompt}`);
        }
        const answer = answers.shift();
        if (answer === undefined)
          throw new Error(`unexpected prompt: ${prompt}`);
        return answer;
      },
    });
    return { code, out, err };
  } finally {
    stdout.mockRestore();
    stderr.mockRestore();
    await releaseVaultKv();
  }
}

let restoreCeremony: (() => void) | undefined;

beforeEach(() => {
  restoreCeremony = installCliPasskeyCeremony();
});

afterEach(() => {
  restoreCeremony?.();
  restoreCeremony = undefined;
});

it("keeps two passkey vault roots separate", async () => {
  const directory = await mkdtemp(join(tmpdir(), "os-cli-customer-vault-"));
  const customerA = join(directory, "customer-a");
  const customerB = join(directory, "customer-b");
  const secretA = "customer-a-private-value";
  const secretB = "customer-b-private-value";
  try {
    for (const [stateDir, name, secret] of [
      [customerA, "Customer A", secretA],
      [customerB, "Customer B", secretB],
    ] as const) {
      const created = await run(
        ["vault", "new", "secret", "--name", name],
        stateDir,
        [secret],
      );
      expect(created.code).toBe(0);
      expect(created.out).toContain(`Created secret ${name}.`);
      expect(created.out + created.err).not.toContain(secret);
      const exported = await run(
        ["vault", "export", "--out", join(stateDir, "export.json")],
        stateDir,
        [],
      );
      expect(exported.code).toBe(0);
      expect(await readVaultTree(stateDir)).not.toContain(secret);
      expect(
        await readFile(join(stateDir, "export.json"), "utf8"),
      ).not.toContain(secret);
    }

    const exportA = await readFile(join(customerA, "export.json"), "utf8");
    const exportB = await readFile(join(customerB, "export.json"), "utf8");
    const partsA = readVaultFile(exportA);
    const partsB = readVaultFile(exportB);
    expect(partsA.header).not.toEqual(partsB.header);
    expect(partsA.header.unlocks?.passkey).toBeTruthy();
    expect(partsB.header.unlocks?.passkey).toBeTruthy();
    expect(partsA.header.wrap).toBeUndefined();
    expect(partsB.header.wrap).toBeUndefined();
    expect(partsA.body).not.toEqual(partsB.body);

    const listedA = await run(["vault", "list"], customerA, []);
    const listedB = await run(["vault", "list"], customerB, []);
    expect(listedA.code).toBe(0);
    expect(listedB.code).toBe(0);
    expect(listedA.out).toContain("Customer A");
    expect(listedA.out).not.toContain("Customer B");
    expect(listedA.out).not.toContain(secretA);
    expect(listedA.out).not.toContain(secretB);
    expect(listedB.out).toContain("Customer B");
    expect(listedB.out).not.toContain("Customer A");
    expect(listedB.out).not.toContain(secretA);
    expect(listedB.out).not.toContain(secretB);

    const swapped = join(directory, "swapped.json");
    await writeFile(swapped, JSON.stringify({ ...partsA, body: partsB.body }));
    const refused = await run(["vault", "import", swapped], customerA, [
      "not-a-vault-seal",
    ]);
    expect(refused.code).toBe(1);
    expect(refused.err).toContain("opens with its passkey");
    expect(refused.out + refused.err).not.toContain(secretA);
    expect(refused.out + refused.err).not.toContain(secretB);
    const stillA = await run(["vault", "list"], customerA, []);
    expect(stillA.out).toContain("Customer A");
    expect(stillA.out).not.toContain("Customer B");
  } finally {
    await releaseVaultKv();
    await rm(directory, { recursive: true, force: true });
  }
});
