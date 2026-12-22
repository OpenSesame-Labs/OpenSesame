import { isAiConnectionProvider } from "@opensesame/app-core/lib/ai-connections/presets.js";
import { readAiConnection } from "@opensesame/app-core/lib/ai-connections/store.js";
import { isAiModelProvider } from "@opensesame/app-core/lib/ai-model-provider.js";
import type {
  Connection,
  Provider,
} from "@opensesame/app-core/lib/connections.js";
import { readDeviceRows } from "@opensesame/app-core/lib/device-connector-records.js";
import { isNativeDeviceConnection } from "@opensesame/app-core/lib/device-connector-view.js";
import { isSecretBackendProvider } from "@opensesame/app-core/lib/secret-backends/presets.js";
import { isSelfHostedConnector } from "@opensesame/app-core/lib/self-hosted-connectors.js";
import type { Flash } from "@opensesame/app-core/sections/connections/shared.js";
import { useState } from "react";
import { AiConnectionPanels } from "./ai/AiConnectionPanels.js";
import { ModelKeysPanel } from "./ai/keys/ModelKeysPanel.js";
import { BoatPanels } from "./boat/BoatPanels.js";
import { ConnectPanels, isConnectConnection } from "./connect/ConnectPanels.js";
import {
  NativeConnectorPanels,
  nativeSettingsDescriptor,
} from "./connect/NativeConnectorPanels.js";
import { GithubNativeAppPanels } from "./GithubNativeAppPanels.js";
import { IdentityConnectionPanels } from "./identity/IdentityConnectionPanels.js";
import { SecretBackendPanels } from "./secret-backends/SecretBackendPanels.js";
import { TailscalePanels } from "./tailscale/TailscalePanels.js";

type Props = {
  provider: Provider;
  connection: Connection | null;
  online: boolean;
  onFlash: (flash: Flash) => void;
  onChanged: () => void;
  identityExperience: boolean;
  nativeExperience: boolean;
  guideReady?: boolean;
  onConnect: "only" | "beside" | null;
  deviceSeal: boolean;
  secretBackendExperience?: boolean;
};
/** Specialized saved Linear rows retain their original header and custody ceremony. */
export function nativeSettingsPageDescriptor(
  provider: Provider,
  connection: Connection | null,
) {
  return provider.id === "linear" &&
    connection !== null &&
    isSelfHostedConnector(connection) &&
    !isNativeDeviceConnection(connection)
    ? null
    : nativeSettingsDescriptor(provider);
}

function NativeSettingsPanels(props: Props) {
  const { provider, connection } = props;
  if (provider.id === "github") return <GithubNativeAppPanels {...props} />;
  return (
    <>
      <NativeConnectorPanels key={provider.id} {...props} />
      {connection?.status === "active" && isAiModelProvider(provider) ? (
        <ModelKeysPanel
          providerId={provider.id}
          providerName={provider.displayName}
          connectionId={connection.connectionId}
        />
      ) : null}
    </>
  );
}
export function SettingsPageConnectPanels(props: Props) {
  const { provider, connection, nativeExperience, identityExperience } = props;
  // Boat is configured by claiming an account (auth.md), not by a key.
  if (provider.id === "boat" && !isConnectConnection(connection))
    return (
      <BoatPanels
        connection={connection}
        onFlash={props.onFlash}
        onChanged={props.onChanged}
      />
    );
  if (provider.id === "tailscale" && !isConnectConnection(connection))
    return <TailscalePanels {...props} />;
  // Linear composes default MCP and advanced GraphQL, and owns its saved routes.
  if (provider.id === "linear") return <ConnectPanels {...props} />;
  // A native connector row created before the provider gained an AI contract
  // has no AI record. Keep that row on its native page: the AI form would show
  // an empty key over sealed custody and could orphan it on save.
  const nativeAiRecord = readNativeAiRecord(connection);
  if (
    isAiConnectionProvider(provider.id) &&
    !isConnectConnection(connection) &&
    (!connection || nativeAiRecord)
  )
    return <AiSettingsPanels {...props} />;
  if (isSecretBackendProvider(provider.id) && !isConnectConnection(connection))
    return (
      <SecretBackendPanels
        key={`${provider.id}/${connection?.connectionId ?? "new"}`}
        {...props}
      />
    );
  if (identityExperience)
    return (
      <IdentityConnectionPanels
        key={`${provider.id}/${connection?.connectionId ?? "new"}`}
        {...props}
      />
    );
  if (nativeExperience) return <NativeSettingsPanels {...props} />;
  return <HostedSettingsPanels {...props} />;
}

function readNativeAiRecord(connection: Connection | null) {
  return connection && !isConnectConnection(connection)
    ? readAiConnection(connection.connectionId)
    : null;
}

/**
 * Which panel is on screen. A save writes its row before it finishes, and that
 * row changes `connection` here. Replacing the panel then would abort the
 * save's last check and lose its answer, so the panel stays until the save
 * ends, and stays after it when the new row is the one it saved. A connection
 * that existed before the save is somebody navigating, and is another panel.
 */
function useAiPanel(providerId: string, connectionId: string | undefined) {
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
  const setSaving = (saving: boolean) =>
    setBefore(saving ? readDeviceRows().map((row) => row.connectionId) : null);
  const onSaved = (own: string) => setShown((was) => ({ ...was, own }));
  return { key: panel.turn, setSaving, onSaved };
}

function AiSettingsPanels({ provider, connection, onFlash, onChanged }: Props) {
  const panel = useAiPanel(provider.id, connection?.connectionId);
  return (
    <AiConnectionPanels
      key={panel.key}
      providerId={provider.id}
      connectionId={connection?.connectionId}
      onFlash={onFlash}
      onChanged={(saved) => {
        if (saved) panel.onSaved(saved);
        onChanged();
      }}
      onSaving={panel.setSaving}
    />
  );
}

function HostedSettingsPanels(props: Props) {
  const { onConnect, deviceSeal, connection } = props;
  if (
    onConnect &&
    (!deviceSeal ||
      isSelfHostedConnector(connection) ||
      isConnectConnection(connection))
  )
    return <ConnectPanels {...props} />;
  return null;
}
