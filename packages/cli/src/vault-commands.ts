/**
 * `opensesame-id vault verify <file>` and `vault ls <file>` (ADR 0133 §5):
 * open a sealed vault export or offline backup with that file's own
 * password, through the same read path the Pages PWA uses, and print what
 * may be shown — the tomb, whether the body is bound to it, its revision,
 * and each item's name, kind and path. No field value is ever printed.
 * The file password is not a vault seal. It is read from a terminal only.
 */
import { readFile } from "node:fs/promises";
import { configureHost } from "@opensesame/app-core/host.js";
import { createNodeHost } from "@opensesame/app-core/node/host.js";
import { scrubText } from "@opensesame/log-scrub";
import {
  type OpenedVaultFile,
  VaultCorruptError,
  WrongPasswordError,
  openVaultFile,
} from "@opensesame/vault-core";
import { emit } from "./output.js";
import type { ParsedCommand } from "./parse.js";
import { readPasswordFromTty } from "./tty-password.js";

type VaultCommand = Extract<
  ParsedCommand,
  { name: "vault-verify" | "vault-ls" }
>;

export interface VaultDependencies {
  /** Read the backup file's password; the default reads the terminal only. */
  readPassword?: (prompt: string) => Promise<string>;
}

function describe(opened: OpenedVaultFile): string {
  const binding = opened.bound ? "bound to" : "legacy body, unbound from";
  const rev = opened.rev === null ? "" : `, revision ${opened.rev}`;
  const count = `${opened.items.length} item${opened.items.length === 1 ? "" : "s"}`;
  return `${opened.format}: ${binding} ${opened.tomb}${rev}, ${count}`;
}

function refusal(error: Error): string {
  if (error instanceof WrongPasswordError) return "Wrong backup password.";
  if (error instanceof VaultCorruptError)
    return `Not a readable vault file: ${scrubText(error.message)}`;
  return scrubText(error.message);
}

export async function runVaultCommand(
  command: VaultCommand,
  deps: VaultDependencies | undefined,
): Promise<number> {
  configureHost(createNodeHost());
  const text = await readFile(command.file, "utf8");
  const readPassword = deps?.readPassword ?? readPasswordFromTty;
  const password = await readPassword("Backup password: ");
  let opened: OpenedVaultFile;
  try {
    opened = await openVaultFile(text, password);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    process.stderr.write(`${refusal(error)}\n`);
    return 1;
  }
  const summary = {
    ok: true,
    format: opened.format,
    tomb: opened.tomb,
    bound: opened.bound,
    rev: opened.rev,
    concealed: [...opened.concealed],
  };
  if (command.name === "vault-verify") {
    emit(command.flags, `OK — ${describe(opened)}`, {
      ...summary,
      items: opened.items.length,
    });
    return 0;
  }
  // A concealed file is listed by name and never by value (ADR 0160 §5).
  const lines = [
    ...opened.items.map((item) => `${item.path}\t${item.kind}`),
    ...opened.concealed.map((path) => `${path}\tconcealed`),
  ];
  emit(command.flags, [describe(opened), ...lines].join("\n"), {
    ...summary,
    items: opened.items.map(({ id, name, kind, path }) => ({
      id,
      name,
      kind,
      path,
    })),
  });
  return 0;
}
