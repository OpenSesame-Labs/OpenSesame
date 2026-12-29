import type {
  Connection,
  Provider,
} from "@opensesame/app-core/lib/connections.js";
import {
  buildConnectorReminder,
  hasConnectorReminder,
} from "@opensesame/app-core/lib/identity-graph.js";
import {
  type Flash,
  errorText,
} from "@opensesame/app-core/sections/connections/shared.js";
import { useState } from "react";
import { IconCheck, IconVault, IconX } from "../../components/Icons.js";
import { useVault, useVaultStore } from "../../lib/vault/hooks.js";

/** After a connect, offer to drop a pointer (never the token) into the vault. */
export function VaultReminderBanner({
  offer,
  onFlash,
  onDismiss,
}: {
  offer: { provider: Provider; connection: Connection };
  onFlash: (flash: Flash | null) => void;
  onDismiss: () => void;
}) {
  const { items } = useVault();
  const store = useVaultStore();
  const [busy, setBusy] = useState(false);
  if (hasConnectorReminder(items, offer.connection)) return null;

  async function save() {
    setBusy(true);
    try {
      await store.addItems([
        buildConnectorReminder(offer.provider, offer.connection),
      ]);
      onFlash({
        tone: "ok",
        text: `Added a reminder for ${offer.provider.displayName}. Your vault stores only a link.`,
      });
      onDismiss();
    } catch (error) {
      onFlash({ tone: "err", text: errorText(error) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <output className="note note--ok vault-reminder">
      <IconCheck />
      <span>
        Saved {offer.provider.displayName}. Add a link to your vault? Your
        sign-in details stay separate.
      </span>
      <div className="actions">
        <button
          type="button"
          className="icon-btn"
          disabled={busy}
          onClick={() => void save()}
          aria-label="Remember in vault"
          title="Remember in vault"
        >
          <IconVault size={17} />
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={onDismiss}
          aria-label="Not now"
          title="Not now"
        >
          <IconX size={17} />
        </button>
      </div>
    </output>
  );
}
