import type { Provider } from "@opensesame/app-core/lib/connections.js";
import { deviceConnection } from "@opensesame/app-core/lib/device-connectors.js";
import { getBundledProviders } from "@opensesame/app-core/lib/embedded-catalog.js";
import {
  hasConnectRoute,
  mergeVercelCatalog,
} from "@opensesame/app-core/lib/vercel-connect-catalog.js";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, vi } from "vitest";
import { ConnectorSettingsPage } from "../SettingsPage.js";

/** Resolve the real provider and create a new flash spy on every render. */
export function connectorMount(providerId: string) {
  return function mount(id?: string) {
    const provider = mergeVercelCatalog(getBundledProviders()).find(
      (row) => row.id === providerId,
    );
    if (!provider)
      throw new Error(`Missing actual ${providerId} catalog provider`);
    expect(hasConnectRoute(provider.id)).toBe(true);
    return mountConnectorSettings(provider, id);
  };
}

/** Render a bundled settings panel, including providers without a separate connect route. */
export function mountConnectorSettings(
  provider: Provider,
  id?: string,
  {
    path = `/settings/connections/${provider.id}`,
    includeSelected = false,
  } = {},
) {
  const connection = id ? deviceConnection(id) : null;
  const onFlash = vi.fn();
  const onChanged = vi.fn();
  return {
    ...render(
      <MemoryRouter initialEntries={[path]}>
        <ConnectorSettingsPage
          provider={provider}
          providerId={provider.id}
          connection={connection}
          connections={includeSelected && connection ? [connection] : []}
          loading={false}
          online
          canConfigure
          configureHint=""
          flash={null}
          rememberOffer={null}
          onFlash={onFlash}
          onRememberOffer={() => {}}
          onChanged={onChanged}
        />
      </MemoryRouter>,
    ),
    onFlash,
    onChanged,
  };
}

export function mountContract(provider: { id: string }, connectionId?: string) {
  return connectorMount(provider.id)(connectionId);
}
