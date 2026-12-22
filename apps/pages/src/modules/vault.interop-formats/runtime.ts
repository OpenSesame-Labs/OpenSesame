/**
 * `vault.interop-formats` — reading other managers' exports (KDBX, CXF,
 * CSV, ZIP, `.1pux`, browser and manager formats): the import pipeline
 * (`lib/vault/import/`), the vault's Import key and the sheet it opens.
 *
 * The Import key is a `vault-command`: it sits beside the vault's name and
 * lock in the header, before Export, opens the OS file picker, and the sheet it
 * opens previews the file and merges it under one explicit action (ADR 0052
 * §6). An OpenSesame encrypted backup picked there is restored with its
 * master password.
 *
 * `kdbxweb` and `hash-wasm` are exclusive to this capability, and even
 * inside it they are `import()`ed from `parse()`
 * (`lib/vault/import/formats/kdbx.ts`) rather than at module scope —
 * Argon2 in Wasm is large, and a person who never opens a KDBX file never
 * fetches it. Activating this capability therefore loads no Wasm either.
 *
 * The header is drawn at every width, so a phone reaches the same key.
 *
 * Egress: none. Every byte read is a file the person chose through an
 * `<input type="file">`; no format handler fetches anything. A type's Export
 * writes its CXF file only to the person's own disk, on their confirmation.
 *
 * Side effects: none at import — the key reads nothing until a file is
 * picked, and the pipeline registers no handler until it is called.
 */

import type {
  CapabilityRuntime,
  VaultCommandContribution,
} from "@opensesame/app-core/lib/capabilities/runtime-contract.js";
import {
  ImportKey,
  TypeImportEntry,
  TypeImportKey,
} from "../../sections/vault/import/ImportKey.js";
import {
  TypeExportEntry,
  TypeExportKey,
} from "../../sections/vault/import/TypeExport.js";
import { createActivation } from "../activation.js";

export const CAPABILITY = "vault.interop-formats";

/**
 * The vault's Import key in the header, before its Export key; and a type's
 * own Import in that type's list, which reads only that type's files.
 */
export const IMPORT_COMMAND: VaultCommandContribution = {
  id: "import",
  order: 10,
  Command: ImportKey,
  TypeCommand: TypeImportKey,
  TypeEntry: TypeImportEntry,
};

/**
 * A type's own Export in that type's list, after its Import: that type's
 * items as an encrypted file the vault's own unlock opens, or, by choice, as a
 * plain CXF file written only once the person says they understand it is not
 * encrypted. The whole vault's Export stays the encrypted backup.
 */
export const TYPE_EXPORT_COMMAND: VaultCommandContribution = {
  id: "type-export",
  order: 20,
  TypeCommand: TypeExportKey,
  TypeEntry: TypeExportEntry,
};

export const capabilityRuntime: CapabilityRuntime = {
  capability: CAPABILITY,
  async activate(ctx) {
    const activation = createActivation(ctx, CAPABILITY);
    if (activation.disposed()) return activation.handle();

    activation.register("vault-command", IMPORT_COMMAND);
    activation.register("vault-command", TYPE_EXPORT_COMMAND);

    return activation.handle();
  },
};
