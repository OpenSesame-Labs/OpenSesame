import {
  type Connection,
  type Provider,
  listConnections,
} from "@opensesame/app-core/lib/connections.js";
import { mergeLocalGitConnections } from "@opensesame/app-core/lib/connections-local-git.js";
import { getBundledProviders } from "@opensesame/app-core/lib/embedded-catalog.js";
import {
  dismissNotice,
  setStatusNotice,
} from "@opensesame/app-core/lib/notices.js";
import { vercelCatalogSeams } from "@opensesame/app-core/lib/vercel-connect-catalog.js";
import { connectionRouteProvider } from "@opensesame/app-core/sections/connections/provider-route.js";
import {
  type Flash,
  type LoadFailure,
  errorText,
} from "@opensesame/app-core/sections/connections/shared.js";
import { noteGuideConnectionsPresent } from "@opensesame/app-core/tutorial/registry/predicates.js";
import {
  type ComponentProps,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useLocation, useParams } from "react-router";
import { usePublishConnections } from "../components/ConnectionsNavigation.js";
import { FailureNotice } from "../components/FailureNotice.js";
import { IconRefresh } from "../components/Icons.js";
import { PageIndex } from "../components/PageIndex.js";
import { StatusMark } from "../components/StatusMark.js";
import { panelFromHash, scrollToPanel } from "../lib/scroll-panel.js";
import { useOnline } from "../lib/use-online.js";
import { GuideCommitScope } from "../tutorial/registry/commit-scope.jsx";
import { useGuideTarget } from "../tutorial/registry/react.jsx";
import { AiProviderSheet } from "./connections/ai/AiProviderSheet.js";
import { useAiSheet } from "./connections/ai/use-ai-sheet.js";
import { CatalogPanel } from "./connections/CatalogPanel.js";
import { ConnectedPanel } from "./connections/ConnectedPanel.js";
import { ConnectorImport, ImportKey } from "./connections/ConnectorImport.js";
import { useConnectTransport } from "./connections/connect/useConnectTransport.js";
import { useProviderCallbacks } from "./connections/connect/useProviderCallbacks.js";
import { CustomOidcConnector } from "./connections/custom-oidc/CustomOidcConnector.js";
import {
  ImportedGroup,
  useImportedDirectory,
} from "./connections/ImportedConnectors.js";
import { NeedsAttention } from "./connections/NeedsAttention.js";
import { connectionsPageSources } from "./connections/page-tree.js";
import { ConnectorSettingsPage } from "./connections/SettingsPage.js";
import {
  currentTailscaleConnections,
  useTailscaleConnections,
} from "./connections/tailscale/useTailscaleConnectionState.js";
import { useScopedState } from "./connections/use-scoped-state.js";
import { useFlashNotice } from "./connections/useFlashNotice.js";
import { VaultReminderBanner } from "./connections/VaultReminderBanner.js";
import "./connections.css";

import { useIdentitySession } from "../bindings/identity.js";
import { useVercelConnectConfigured } from "../bindings/vercel-connect.js";
import { useHashTarget } from "../lib/hash-target.js";
import { useVault } from "../lib/vault/hooks.js";

type ProviderSettingsProps = Omit<
  ComponentProps<typeof ConnectorSettingsPage>,
  "connection"
> & { connectionId?: string };

/** The commit a tour points at, whichever form the provider draws. */
const CONNECT_COMMIT = "connections.connect.commit";

function ProviderSettingsPage({
  connectionId,
  ...props
}: ProviderSettingsProps) {
  if (props.providerId === "custom-oidc")
    return (
      <GuideCommitScope target={CONNECT_COMMIT}>
        <CustomOidcConnector />
      </GuideCommitScope>
    );
  const connection = connectionId
    ? (props.connections.find((item) => item.connectionId === connectionId) ??
      null)
    : props.connections.length === 1
      ? (props.connections[0] ?? null)
      : null;
  return (
    <GuideCommitScope target={CONNECT_COMMIT}>
      <ConnectorSettingsPage {...props} connection={connection} />
    </GuideCommitScope>
  );
}

export function ConnectionsSection() {
  const { providerId, connectionId } = useParams();
  const { hash, search, pathname } = useLocation();
  const online = useOnline();
  // Device connections and imported hosted connections share this list.
  // The embedded catalog stays browsable offline (ADR 0090).
  const connectConfigured = useVercelConnectConfigured();
  const session = useIdentitySession();
  const { tomb } = useVault();
  const imported = useImportedDirectory(tomb);
  const transport = useConnectTransport();
  const [importing, setImporting] = useState(false);

  const [providers, setProviders] = useState<Provider[] | null>(null);
  const [connections, setConnections] = useTailscaleConnections();
  useEffect(() => {
    const ready = hash.startsWith("#connected-")
      ? connections !== null
      : providers !== null;
    if (
      ready &&
      !providerId &&
      /^#(?:attention|connected|catalog)(?:-|$)/.test(hash)
    ) {
      const target = panelFromHash(
        hash === "#catalog-more" ? "#catalog" : hash,
      );
      if (target) scrollToPanel(target);
    }
  }, [hash, providerId, providers, connections]);
  usePublishConnections(providers, connections);
  useHashTarget();
  const [catalogError, setCatalogError] = useState<LoadFailure | null>(null);
  const [loadError, setLoadError] = useState<LoadFailure | null>(null);
  const [loading, setLoading] = useState(false);
  // A flash and the vault reminder belong to the page that raised them: the
  // list, or one provider. Each is read back only on it, so an error from
  // provider A never renders — or reaches the bell — on provider B.
  const flashScope = providerId ?? "connections";
  const [flash, setFlash] = useScopedState<Flash>(flashScope);
  const [rememberOffer, setRememberOffer] = useScopedState<{
    provider: Provider;
    connection: Connection;
  }>(flashScope);

  useFlashNotice(
    flash,
    flashScope,
    connectionRouteProvider(providers, providerId)?.displayName ??
      "Connections",
  );

  const catalogRun = useRef(0);
  const connectionRun = useRef(0);
  const reloadRef = useGuideTarget<HTMLButtonElement>("connections.reload");

  // OAuth-callback landing: the relay bounces the popup here after approval.
  // Same origin as the opener, so the message passes the consent listener
  // and the popup closes itself — the poll would settle anyway, this is
  // just faster and tidier.
  useEffect(() => {
    if (!window.opener) return;
    const returned = new URLSearchParams(search).get("connection");
    if (!returned) return;
    window.opener.postMessage(
      { type: "opensesame:connection", connectionId: returned },
      window.location.origin,
    );
    window.close();
  }, [search]);

  // A coarse count, never a name: `connections.any` is the only thing a guide
  // may learn about what is connected here.
  useEffect(() => {
    noteGuideConnectionsPresent(
      (connections ?? []).some((item) => item.status !== "revoked"),
    );
    return () => noteGuideConnectionsPresent(false);
  }, [connections]);

  const loadCatalog = useCallback(async () => {
    const id = ++catalogRun.current;
    setProviders(vercelCatalogSeams.providers(getBundledProviders()));
    if (catalogRun.current !== id) return;
    setCatalogError(null);
  }, []);

  const catalogFailure =
    catalogError && (providers?.length ?? 0) === 0
      ? catalogError.message
      : null;
  const raisedCatalog = useRef(false);
  useEffect(() => {
    if (catalogFailure) {
      raisedCatalog.current = true;
      setStatusNotice({
        id: "connections:catalog",
        tone: "err",
        title: "Built-in connector catalog unavailable",
        body: catalogFailure,
        retry: () => void loadCatalog(),
        retryLabel: "Try catalog again",
      });
    } else if (raisedCatalog.current) {
      raisedCatalog.current = false;
      dismissNotice("connections:catalog");
    }
  }, [catalogFailure, loadCatalog]);

  const loadConnections = useCallback(async () => {
    const id = ++connectionRun.current;
    setLoading(true);
    try {
      const nextConnections = await listConnections();
      if (connectionRun.current !== id) return;
      setConnections(currentTailscaleConnections(nextConnections));
      setLoadError(null);
    } catch (error) {
      if (connectionRun.current !== id) return;
      setConnections(currentTailscaleConnections(mergeLocalGitConnections([])));
      setLoadError({
        message: errorText(error),
        unreachable: false,
        setupRequired: false,
      });
    } finally {
      if (connectionRun.current === id) setLoading(false);
    }
  }, [setConnections]);

  useProviderCallbacks(search, loadConnections, setFlash);

  // Re-run after Identity changes because the catalog can differ per session.
  // biome-ignore lint/correctness/useExhaustiveDependencies: session is the retry trigger.
  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog, session, providerId]);

  // A Vercel Connect credential sealed (or forgotten) changes what is listed.
  // biome-ignore lint/correctness/useExhaustiveDependencies: held is the retry trigger.
  useEffect(() => {
    void loadConnections();
  }, [loadConnections, transport.held]);

  // A model provider's first connection is a sheet over the catalog, not a
  // page of its own (ADR 0192).
  const ai = useAiSheet({
    providerId,
    connectionId,
    pathname,
    providers,
    connections,
    reload: loadConnections,
    onFlash: setFlash,
  });
  const { provider, providerConnections } = ai;
  if (providerId && (providerId === "custom-oidc" || !ai.target)) {
    return (
      <ProviderSettingsPage
        provider={provider}
        providers={providers ?? []}
        providerId={providerId}
        connectionId={connectionId}
        connections={providerConnections}
        loading={providers === null || connections === null}
        online={online}
        canConfigure={loadError?.setupRequired !== true}
        configureHint={
          connectConfigured
            ? "Authorize this connector to use it from this device."
            : "This deployment has no Connect relay — set VITE_CONNECT_CALLBACK_BASE to enable OAuth."
        }
        flash={flash}
        rememberOffer={rememberOffer}
        onFlash={setFlash}
        onRememberOffer={setRememberOffer}
        onChanged={() => void loadConnections()}
      />
    );
  }

  return (
    <div className="section__inner">
      <header className="section__head conn-head">
        <div className="conn-head__titlerow">
          <h1>Connections</h1>
          <button
            ref={reloadRef}
            type="button"
            className="icon-btn"
            onClick={() => void loadConnections()}
            disabled={loading || !online}
            title={loading ? "Loading…" : "Reload connections"}
            aria-label="Reload connections"
          >
            <IconRefresh size={16} />
          </button>
        </div>
      </header>
      <PageIndex
        entries={connectionsPageSources(providers, connections).flatMap(
          (source) =>
            source.id === "catalog"
              ? [source, ...(source.sections ?? [])]
              : [source],
        )}
      />

      {flash ? (
        <StatusMark
          tone={
            flash.tone === "ok" ? "ok" : flash.tone === "warn" ? "warn" : "err"
          }
          label={flash.text}
        />
      ) : null}

      <FailureNotice
        id="connections:offline"
        title="Offline"
        tone="warn"
        message={
          online
            ? null
            : "This browser is offline. Nothing on this page can be read or changed until it reconnects."
        }
      />

      <NeedsAttention
        connections={connections ?? []}
        providers={providers ?? []}
        onFlash={setFlash}
        onChanged={() => void loadConnections()}
      />

      {rememberOffer ? (
        <VaultReminderBanner
          offer={rememberOffer}
          onFlash={setFlash}
          onDismiss={() => setRememberOffer(null)}
        />
      ) : null}

      <ConnectedPanel
        connections={connections}
        providers={providers ?? []}
        loading={loading}
        setupRequired={loadError?.setupRequired === true}
        tools={
          <ImportKey
            open={importing}
            onToggle={() => setImporting((value) => !value)}
          />
        }
        sheet={
          importing ? (
            <ConnectorImport
              tomb={tomb}
              onFlash={setFlash}
              onImported={() => {
                void imported.reload();
                void loadConnections();
              }}
              onClose={() => {
                setImporting(false);
                document.getElementById("connectors-import")?.focus();
              }}
            />
          ) : null
        }
        imported={
          imported.record ? (
            <ImportedGroup
              record={imported.record}
              busy={imported.busy}
              onResync={() => void imported.resync(setFlash)}
            />
          ) : null
        }
      />

      <CatalogPanel providers={providers} connections={connections ?? []} />
      {ai.target ? (
        <GuideCommitScope target={CONNECT_COMMIT}>
          <AiProviderSheet
            target={ai.target}
            onFlash={setFlash}
            onClose={ai.close}
            onConnected={ai.connected}
          />
        </GuideCommitScope>
      ) : null}
    </div>
  );
}
