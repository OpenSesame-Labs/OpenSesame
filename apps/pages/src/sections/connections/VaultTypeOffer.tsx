import { enablePack } from "@opensesame/app-core/lib/type-packs/installer.js";
import { isBusy, statusOf } from "@opensesame/app-core/lib/type-packs/state.js";
import { packEntry } from "@opensesame/vault-item-types";
import { useState } from "react";
import { usePackSnapshot } from "../../bindings/type-packs.js";

import { IconCheck, IconPlus } from "../../components/Icons.js";

type CredentialPack = "api-key" | "ssh-key" | "token" | "oauth-client";

/** Connector credentials have their own storage. Only install the standalone
 * vault item type on request, without submitting or copying any form fields. */
export function VaultTypeOffer({ id }: { id: CredentialPack }) {
  const status = statusOf(id, usePackSnapshot());
  const entry = packEntry(id);
  const [requested, setRequested] = useState<string>();
  const installed = status.phase === "on";
  const busy = isBusy(status.phase);
  if (!entry || ((installed || busy) && requested !== id)) return null;

  const label = installed
    ? "Installed"
    : status.phase === "failed"
      ? `Retry installing ${entry.title}`
      : `Install ${entry.title} type`;
  return (
    <div className="field">
      <span aria-live="polite">
        {installed
          ? `${entry.title} is available in your vault.`
          : busy
            ? `Installing ${entry.title}…`
            : status.phase === "failed"
              ? (status.reason ?? "Installation failed.")
              : `Want to save ${entry.plural} as separate vault items?`}
      </span>
      <button
        type="button"
        className="icon-btn"
        aria-label={label}
        title={label}
        aria-disabled={busy || installed}
        onClick={() => {
          if (busy || installed) return;
          setRequested(id);
          enablePack(id);
        }}
      >
        {installed ? <IconCheck size={16} /> : <IconPlus size={16} />}
      </button>
    </div>
  );
}
