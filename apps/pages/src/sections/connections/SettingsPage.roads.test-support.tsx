import type {
  Connection,
  Provider,
} from "@opensesame/app-core/lib/connections.js";
import { CATALOG_ROW_JSON } from "@opensesame/app-core/lib/connector-catalog.generated.js";
import { providerFromView } from "@opensesame/app-core/lib/connector-catalog.js";
import { getBundledProviders } from "@opensesame/app-core/lib/embedded-catalog.js";
import { mergeVercelCatalog } from "@opensesame/app-core/lib/vercel-connect-catalog.js";
import { connectionRouteProvider } from "@opensesame/app-core/sections/connections/provider-route.js";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { vi } from "vitest";
import { ConnectorSettingsPage } from "./SettingsPage.js";

type PageProps = Parameters<typeof ConnectorSettingsPage>[0];
type PageOptions = Partial<Omit<PageProps, "provider" | "connections">> & {
  path?: string;
};

/** Build a fresh page for each render. A family route may differ from the provider id. */
export function settingsPage(provider: Provider, options: PageOptions = {}) {
  const {
    providerId = provider.id,
    connection = null,
    path = `/settings/connections/${providerId}`,
    ...overrides
  } = options;
  return (
    <MemoryRouter initialEntries={[path]}>
      <ConnectorSettingsPage
        provider={provider}
        providerId={providerId}
        connection={connection}
        connections={connection ? [connection] : []}
        loading={false}
        online
        canConfigure
        configureHint=""
        flash={null}
        rememberOffer={null}
        onFlash={vi.fn()}
        onRememberOffer={vi.fn()}
        onChanged={vi.fn()}
        {...overrides}
      />
    </MemoryRouter>
  );
}

export function provider(id: string): Provider {
  const providers =
    id === "azure-kms"
      ? CATALOG_ROW_JSON.map((row) => providerFromView(JSON.parse(row)))
      : mergeVercelCatalog(getBundledProviders());
  const found = connectionRouteProvider(providers, id);
  if (!found) throw new Error(`${id} is not bundled`);
  return found;
}

export function draw(id: string, connection: Connection | null = null) {
  render(settingsPage(provider(id), { providerId: id, connection }));
}
