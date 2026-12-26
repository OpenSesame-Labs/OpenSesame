import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { runCli } from "./run.js";
import { releaseVaultKv } from "./vault-kv.js";

const PASSWORD = "shared operator password for customer vault test";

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
      readPassword: async () => {
        const answer = answers.shift();
        if (answer === undefined) throw new Error("unexpected password prompt");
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

it("refuses to seal a customer vault with a password", async () => {
  const directory = await mkdtemp(join(tmpdir(), "os-cli-customer-vault-"));
  const customerA = join(directory, "customer-a");
  const customerB = join(directory, "customer-b");
  try {
    for (const [stateDir, name, secret] of [
      [customerA, "Customer A", "customer-a-private-value"],
      [customerB, "Customer B", "customer-b-private-value"],
    ]) {
      const created = await run(
        ["vault", "new", "secret", "--name", name ?? ""],
        stateDir ?? "",
        [PASSWORD, PASSWORD, secret ?? ""],
      );
      expect(created.code).toBe(1);
      expect(created.err).toContain(
        "A password cannot create, seal, or open a vault.",
      );
      expect(created.out + created.err).not.toContain(secret);
    }
  } finally {
    await releaseVaultKv();
    await rm(directory, { recursive: true, force: true });
  }
});
