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
    const onFlash = vi.fn();
    const provider = mergeVercelCatalog(getBundledProviders()).find(
      (row) => row.id === providerId,
    );
    if (!provider)
      throw new Error(`Missing actual ${providerId} catalog provider`);
    expect(hasConnectRoute(provider.id)).toBe(true);
    return {
      ...render(
        <MemoryRouter initialEntries={[`/settings/connections/${providerId}`]}>
          <ConnectorSettingsPage
            provider={provider}
            providerId={provider.id}
            connection={id ? deviceConnection(id) : null}
            connections={[]}
            loading={false}
            online
            canConfigure
            configureHint=""
            flash={null}
            rememberOffer={null}
            onFlash={onFlash}
            onRememberOffer={() => {}}
            onChanged={() => {}}
          />
        </MemoryRouter>,
      ),
      onFlash,
    };
  };
}

export function mountContract(provider: { id: string }, connectionId?: string) {
  return connectorMount(provider.id)(connectionId);
}
