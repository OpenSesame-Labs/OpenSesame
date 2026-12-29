import { modelProtocolLabel } from "@opensesame/app-core/lib/ai-model-provider.js";
import { UNAVAILABLE_LABEL } from "@opensesame/app-core/lib/browser-disposition.js";
import { connectPlan } from "@opensesame/app-core/lib/connect-plan.js";
import type {
  Connection,
  Provider,
} from "@opensesame/app-core/lib/connections.js";
import type { ConnectorCardAction } from "@opensesame/app-core/lib/connector-action-capability.js";
import { isManagedConnector } from "@opensesame/app-core/lib/managed-connectors.js";
import { readNativeConnector } from "@opensesame/app-core/lib/native-connector-store.js";
import { catalogTileNote } from "@opensesame/app-core/lib/vercel-connect-catalog.js";
import { connectorPath } from "@opensesame/app-core/sections/connections/shared.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "react-router";
import { ActionKey } from "../../components/ActionKey.js";
import { EmptyTip } from "../../components/EmptyTip.js";
import { FailureNotice } from "../../components/FailureNotice.js";
import { IconKey } from "../../components/IconKey.js";
import {
  IconArrowRight,
  IconChevronDown,
  IconLock,
  IconMonitor,
  IconPlus,
  IconX,
} from "../../components/Icons.js";
import { useListingSearch } from "../../components/SlashSearch.js";
import { StatusMark, statusTone } from "../../components/StatusMark.js";
import { useNarrow } from "../../lib/use-narrow.js";
import { useGuideTarget } from "../../tutorial/registry/react.jsx";
import { ConnectorMark } from "./ConnectorMark.js";
import {
  catalogConnectorAction,
  preferredCatalogConnection,
} from "./catalog-connector-action.js";
import {
  catalogAuthMethods,
  catalogSearchText,
  curatedCatalogProviders,
} from "./catalog-selection.js";
import { InstalledConnectorActions } from "./InstalledConnectorActions.js";
import { identityConnectionMethodLabel } from "./identity/identity-ui-values.js";
import { CONNECTIONS_PAGE_SIZE, nextPageCount } from "./page-cap.js";

export function authKindLabel(provider: Provider): string {
  if (isManagedConnector(provider.id)) return "Managed";
  if (provider.id === "openrouter") return "Delegated sign-in";
  if (provider.authKind === "api_key") return "API key";
  if (provider.authKind === "configuration") return "Configuration";
  return "OAuth";
}

/** A model provider's tile also says which API it speaks (ADR 0192). */
function withModelProtocol(provider: Provider, label: string): string {
  const protocol =
    provider.category === "ai_model_provider"
      ? modelProtocolLabel(provider.id)
      : null;
  return protocol ? `${label} · ${protocol}` : label;
}

export function catalogMethodLabel(provider: Provider): string {
  const identity = identityConnectionMethodLabel(provider.id);
  if (identity) return identity;
  const plan = connectPlan(provider.id);
  if (!plan) return withModelProtocol(provider, authKindLabel(provider));
  const labels = plan.methods.flatMap((method) => {
    if (method.kind === "mcp") return ["MCP"];
    if (method.kind === "oauth" && method.preset) return ["OAuth"];
    if (method.kind === "api-key" && method.preset) return ["API key"];
    return [];
  });
  return withModelProtocol(
    provider,
    [...new Set(labels)].join(" · ") || "Configuration",
  );
}

/** Enter in the prompt lands on the first tile, when the search left one. */
function focusFirstTile(): boolean {
  const tile = document.querySelector<HTMLElement>(
    "#catalog .conn-tile summary, #catalog .conn-tile a, #catalog .conn-tile button",
  );
  tile?.focus();
  return tile !== null && document.activeElement === tile;
}

function useCatalogWindow(total: number, searching: boolean, hash: string) {
  const narrow = useNarrow();
  const [count, setCount] = useState(CONNECTIONS_PAGE_SIZE);
  // Search and direct targets must work even before the user scrolls.
  const visible =
    narrow && !searching && !hash.startsWith("#catalog-") ? count : total;
  const more = nextPageCount(total, visible);
  const sentinel = useRef<HTMLButtonElement>(null);
  const focusFrom = useRef(0);
  const showMore = useCallback(() => {
    if (document.activeElement === sentinel.current)
      focusFrom.current = visible + 1;
    setCount(visible + more);
  }, [visible, more]);
  useEffect(() => {
    if (focusFrom.current) {
      const tile = document.querySelector<HTMLElement>(
        `#catalog .conn-tile:nth-child(${focusFrom.current})`,
      );
      (
        tile?.querySelector<HTMLElement>("a, button:enabled, summary") ?? tile
      )?.focus();
    }
    focusFrom.current = 0;
    const button = sentinel.current;
    if (!button || !more || !globalThis.IntersectionObserver) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) showMore();
      },
      { rootMargin: "400px" },
    );
    observer.observe(button);
    return () => observer.disconnect();
  }, [showMore, more]);

  return { visible, more, sentinel, showMore };
}

function useCatalog(
  providers: Provider[] | null,
  query: string | undefined | null,
  hash: string,
) {
  const normalizedQuery = (query ?? "").trim().toLocaleLowerCase();
  const catalog = useMemo(
    () =>
      curatedCatalogProviders(providers ?? [], {
        includeFeatured: true,
        includeFamilies: true,
      }).map((provider) => ({
        provider,
        text: catalogSearchText(provider),
      })),
    [providers],
  );
  const catalogProviders = normalizedQuery
    ? catalog.filter(({ text }) => text.includes(normalizedQuery))
    : catalog;
  const { visible, more, sentinel, showMore } = useCatalogWindow(
    catalogProviders.length,
    Boolean(normalizedQuery),
    hash,
  );
  const tiles = useMemo(
    () =>
      catalogProviders.slice(0, visible).map(({ provider }) => ({
        provider,
        methods: catalogAuthMethods(provider),
      })),
    [catalogProviders, visible],
  );
  return { tiles, more, sentinel, showMore };
}

/** The connector catalog: one searchable list, brand-marked tiles. */
export function CatalogPanel({
  providers,
  connections = [],
}: {
  providers: Provider[] | null;
  connections?: Connection[];
}) {
  const search = useListingSearch(focusFirstTile);
  const { hash } = useLocation();
  useEffect(() => {
    if (hash.startsWith("#catalog-")) search.close();
  }, [hash, search.close]);
  const panelRef = useGuideTarget<HTMLElement>("connections.catalog");
  // The catalog is searched in the status-line prompt, so the guide points
  // at that field while this panel is on screen.
  const pickerRef = useGuideTarget<HTMLElement>("connections.provider-picker");
  useEffect(() => {
    pickerRef(document.getElementById("command-bar-input"));
    return () => pickerRef(null);
  }, [pickerRef]);
  const { tiles, more, sentinel, showMore } = useCatalog(
    providers,
    search.query,
    hash,
  );
  const sealKeyMissing = (providers ?? []).some((provider) =>
    provider.missingConfig.some((name) => name.includes("CONNECTION_KEY")),
  );

  return (
    <section id="catalog" className="panel" ref={panelRef}>
      <div className="panel__head conn-catalog__head">
        <h2>Add a connection</h2>
        <Link
          id="catalog-add"
          className="icon-btn icon-btn--sm"
          aria-label="Add a custom connection"
          title="Add a custom connection"
          to="/connections/custom-oidc"
        >
          <IconPlus size={16} />
        </Link>
      </div>

      <div className="panel__body">
        {providers === null ? (
          <p className="hint">Loading the connector catalog…</p>
        ) : (
          <>
            <FailureNotice
              id="connections:sealing"
              title="Save connection"
              tone="warn"
              message={
                sealKeyMissing
                  ? "Ask your administrator to finish setup before saving a connection."
                  : null
              }
            />

            <ul className="conn-grid">
              {tiles.map(({ provider, methods }) => (
                <ProviderTile
                  key={provider.id}
                  provider={provider}
                  methods={methods}
                  connection={preferredCatalogConnection(provider, connections)}
                />
              ))}
            </ul>
            {more > 0 ? (
              <div className="go-row">
                <ActionKey
                  type="button"
                  ref={sentinel}
                  aria-label={`Load ${more} more`}
                  onClick={showMore}
                >
                  <IconChevronDown size={18} />
                </ActionKey>
              </div>
            ) : null}
            {tiles.length === 0 ? (
              <div className="empty conn-marketplace-empty">
                <h3>No matching connectors</h3>
                <p>Try a provider name, tag, or connector ID.</p>
                <EmptyTip tip="keymap" />
                <IconKey label="Clear search" small onClick={search.close}>
                  <IconX size={16} />
                </IconKey>
              </div>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}

/** What the method line adds to the name and the tags: a row says it once. */
function untaggedKind(provider: Provider, methods: readonly string[]): string {
  const said = new Set(
    [provider.displayName, ...methods].map((text) => text.toLowerCase()),
  );
  return catalogMethodLabel(provider)
    .split(" · ")
    .filter((part) => !said.has(part.toLowerCase()))
    .join(" · ");
}

function ProviderTile({
  provider,
  methods,
  connection,
}: {
  provider: Provider;
  methods: readonly string[];
  connection: Connection | null;
}) {
  const action = catalogConnectorAction(provider, connection);
  const note =
    action.kind === "configure" || action.kind === "resume"
      ? catalogTileNote(
          provider,
          connection,
          connection
            ? readNativeConnector(connection.connectionId)?.configuration.method
            : undefined,
        )
      : null;
  const kind = untaggedKind(provider, methods);
  const tagsId = `catalog-${encodeURIComponent(provider.id)}-tags`;
  const { hash } = useLocation();
  return (
    <li
      tabIndex={-1}
      className={`conn-tile${hash === `#catalog-${encodeURIComponent(provider.id)}` ? " is-selected" : ""}`}
      id={`catalog-${encodeURIComponent(provider.id)}`}
    >
      <TileBody provider={provider} action={action} describedBy={tagsId}>
        <ConnectorMark
          providerId={provider.id}
          displayName={provider.displayName}
          size={32}
        />
        <span className="conn-tile__copy">
          <span className="conn-tile__name">{provider.displayName}</span>
          {kind ? <span className="conn-tile__kind">{kind}</span> : null}
          <span className="conn-tile__tags" id={tagsId}>
            {methods.map((method) => (
              <span className="conn-tag conn-tag--method" key={method}>
                {method}
              </span>
            ))}
          </span>
        </span>
        {note ? (
          <StatusMark tone={statusTone(note.tone)} label={note.label} />
        ) : null}
      </TileBody>
    </li>
  );
}

function TileBody({
  provider,
  action,
  describedBy,
  children,
}: {
  provider: Provider;
  action: ConnectorCardAction;
  describedBy?: string;
  children: React.ReactNode;
}) {
  if (action.kind === "configure")
    return (
      <InstalledConnectorActions
        provider={provider}
        connectionId={action.connectionId}
        describedBy={describedBy}
      >
        {children}
      </InstalledConnectorActions>
    );
  if (action.kind === "native" || action.kind === "unavailable") {
    const label = action.reason
      ? UNAVAILABLE_LABEL[action.reason]
      : action.kind === "native"
        ? "Desktop app required"
        : "Unavailable";
    const face = (
      <>
        {children}
        {action.kind === "native" ? (
          <IconMonitor className="conn-tile__go" size={18} title={label} />
        ) : (
          <IconLock className="conn-tile__go" size={18} title={label} />
        )}
      </>
    );
    return action.kind === "native" && action.install ? (
      <a
        className="conn-tile__link"
        tabIndex={-1}
        href={action.install.href}
        aria-label={action.install.label}
        aria-describedby={describedBy}
      >
        {face}
      </a>
    ) : (
      <span className="conn-tile__link" title={label}>
        {face}
      </span>
    );
  }
  return (
    <Link
      className="conn-tile__link"
      tabIndex={-1}
      aria-label={`${action.kind === "resume" ? "Resume sign-in to" : "Connect"} ${provider.displayName}`}
      aria-describedby={describedBy}
      to={connectorPath(
        provider.id,
        action.kind === "resume" ? action.connectionId : undefined,
      )}
    >
      {children}
      {action.kind === "resume" ? (
        <IconArrowRight className="conn-tile__go" size={18} />
      ) : (
        <IconPlus className="conn-tile__go" size={18} />
      )}
    </Link>
  );
}
