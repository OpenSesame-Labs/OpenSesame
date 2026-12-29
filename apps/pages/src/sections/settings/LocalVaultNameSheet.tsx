import {
  type DeviceVault,
  localVaultName,
} from "@opensesame/app-core/lib/vaults.js";
import { useState } from "react";
import { CeremonySheet } from "../../components/CeremonySheet.js";
import { CeremonyShell } from "../../components/CeremonyShell.js";
import { FieldShell } from "../../components/FieldShell.js";
import { IconEdit } from "../../components/Icons.js";

export function LocalVaultNameSheet({
  vault,
  busy,
  onSave,
  onClose,
}: {
  vault: DeviceVault;
  busy: boolean;
  onSave: (name: string) => void;
  onClose: () => void;
}) {
  const original = localVaultName(vault.id);
  const [name, setName] = useState(original);
  const save = () => onSave(name.trim());
  return (
    <CeremonySheet
      title="Rename for me"
      mark={<IconEdit size={20} />}
      onClose={onClose}
    >
      <form
        aria-label="Rename for me"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && name.trim() !== original) save();
        }}
      >
        <CeremonyShell
          ok
          name={vault.label}
          facts={[
            {
              key: "Applies to",
              value:
                vault.kind === "guest"
                  ? "this session only"
                  : "your account on this device",
            },
            {
              key: "Reset",
              value: "clear the field to restore the original name",
            },
          ]}
          primary={{
            label: name.trim() ? "Save local name" : "Restore original name",
            submit: true,
            busy,
            disabled: name.trim() === original,
            onClick: save,
          }}
        >
          <FieldShell
            label="Local name"
            maxLength={64}
            autoComplete="off"
            placeholder={original ? "Original name" : vault.label}
            value={name}
            onValueChange={setName}
            disabled={busy}
          />
        </CeremonyShell>
      </form>
    </CeremonySheet>
  );
}
