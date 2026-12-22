import type { Connection } from "@opensesame/app-core/lib/connections.js";
import { readDeviceRows } from "@opensesame/app-core/lib/device-connector-records.js";
import type { Flash } from "@opensesame/app-core/sections/connections/shared.js";
import { type ComponentProps, useState } from "react";
import { AiConnectionPanels } from "./ai/AiConnectionPanels.js";
import { IdentityConnectionPanels } from "./identity/IdentityConnectionPanels.js";
import { SecretBackendPanels } from "./secret-backends/SecretBackendPanels.js";

/**
 * Which panel is on screen. A save writes its row before it finishes, and that
 * row changes `connection` here. Replacing the panel then would lose the
 * save's answer, so the panel stays until the save ends, and stays after it
 * when the new row is the one it saved. A connection that existed before the
 * save is somebody navigating, and is another panel.
 */
function useHeldPanel(
  providerId: string,
  connectionId: string | undefined,
  onChanged: () => void,
) {
  const [before, setBefore] = useState<readonly string[] | null>(null);
  const arrived = { providerId, seen: connectionId, own: connectionId };
  const [shown, setShown] = useState({ ...arrived, turn: 0 });
  const fresh = { ...arrived, turn: shown.turn + 1 };
  const ownRow =
    before !== null && !!connectionId && !before.includes(connectionId);
  let panel = shown;
  if (shown.providerId !== providerId) panel = fresh;
  else if (!ownRow && shown.seen !== connectionId)
    panel =
      shown.own === connectionId ? { ...shown, seen: connectionId } : fresh;
  if (panel !== shown) setShown(panel);
  const { turn } = panel;
  const events = {
    onSaving: (saving: boolean) =>
      setBefore(
        saving ? readDeviceRows().map((row) => row.connectionId) : null,
      ),
    onChanged: (own?: string) => {
      // A panel already replaced cannot claim the one that replaced it.
      if (own) setShown((was) => (was.turn === turn ? { ...was, own } : was));
      onChanged();
    },
  };
  return { turn, events };
}

export function HeldAiPanels(props: {
  provider: { id: string };
  connection: Connection | null;
  onFlash: (flash: Flash) => void;
  onChanged: () => void;
}) {
  const connectionId = props.connection?.connectionId;
  const { turn, events } = useHeldPanel(
    props.provider.id,
    connectionId,
    props.onChanged,
  );
  return (
    <AiConnectionPanels
      key={turn}
      providerId={props.provider.id}
      connectionId={connectionId}
      onFlash={props.onFlash}
      {...events}
    />
  );
}

export function HeldSecretBackendPanels(
  props: ComponentProps<typeof SecretBackendPanels>,
) {
  const { turn, events } = useHeldPanel(
    props.provider.id,
    props.connection?.connectionId,
    props.onChanged,
  );
  return <SecretBackendPanels key={turn} {...props} {...events} />;
}

export function HeldIdentityPanels(
  props: ComponentProps<typeof IdentityConnectionPanels>,
) {
  const { turn, events } = useHeldPanel(
    props.provider.id,
    props.connection?.connectionId,
    props.onChanged,
  );
  return <IdentityConnectionPanels key={turn} {...props} {...events} />;
}
