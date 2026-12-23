/** @vitest-environment jsdom */
import type {
  Connection,
  Provider,
} from "@opensesame/app-core/lib/connections.js";
import { getBundledProviders } from "@opensesame/app-core/lib/embedded-catalog.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HeldIdentityPanels, HeldSecretBackendPanels } from "./HeldPanels.js";
import { identityConnectionDependencies as identity } from "./identity/identity-connection-dependencies.js";
import { secretBackendDependencies as backends } from "./secret-backends/secret-backend-dependencies.js";

const IDENTITY = {
  name: "identity",
  Panel: HeldIdentityPanels,
  providerId: "better-auth",
  otherId: "auth0",
  confirmation: "Identity configuration saved",
};
const BACKEND = {
  name: "secret backend",
  Panel: HeldSecretBackendPanels,
  providerId: "byo-secret-backend",
  otherId: "bitwarden",
  confirmation: "Secret backend configuration saved",
};
type Kind = typeof IDENTITY | typeof BACKEND;

function bundled(id: string): Provider {
  const provider = getBundledProviders().find((entry) => entry.id === id);
  if (!provider) throw new Error(`Missing provider ${id}`);
  return provider;
}
function connection(providerId: string, connectionId: string): Connection {
  return {
    connectionId,
    connectionRef: `local://${connectionId}`,
    logicalName: connectionId,
    displayName: "Work",
    providerId,
    integrationId: null,
    status: "active",
    statusDetail: null,
    organizationId: "",
    projectId: null,
    ownerKind: "person",
    shareability: "private",
    requestedScopes: [],
    grantedScopes: [],
    accountLabel: null,
    expiresAt: null,
    refreshable: false,
    lastRefreshedAt: null,
    maxInvokeLevel: 0,
    egress: { scheme: "https", authorities: [], pathPrefixes: [] },
    bindings: [],
    createdAt: "2026-12-22T00:00:00.000Z",
    updatedAt: "2026-12-22T00:00:00.000Z",
  };
}
beforeEach(() => {
  vi.spyOn(vaultStore, "onLock").mockImplementation(() => () => {});
  vi.spyOn(backends, "listSecretBackendConnections").mockReturnValue([]);
  vi.spyOn(backends, "readSecretBackendConnection").mockReturnValue(null);
  vi.spyOn(identity, "listIdentityConnections").mockReturnValue([]);
  vi.spyOn(identity, "readIdentityConnection").mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** A save that is still running, and the page that shows it. */
async function startSave(kind: Kind, initial: Connection | null = null) {
  const { Panel } = kind;
  const saved = connection(kind.providerId, "saved-one");
  const page = (shown: Connection | null, id = kind.providerId) => (
    <MemoryRouter>
      <Panel
        provider={bundled(id)}
        connection={shown}
        online
        onFlash={vi.fn()}
        onChanged={vi.fn()}
      />
    </MemoryRouter>
  );
  const view = render(page(initial));
  let settle = (_outcome: Connection | Error) => {};
  const save = () =>
    new Promise<Connection>((resolve, reject) => {
      settle = (outcome) =>
        outcome instanceof Error ? reject(outcome) : resolve(outcome);
    });
  vi.spyOn(backends, "saveSecretBackendConnection").mockImplementation(save);
  vi.spyOn(identity, "saveIdentityConnection").mockImplementation(save);
  async function submit() {
    const form = view.container.querySelector("form");
    if (!form) throw new Error("The panel has no form");
    await act(async () => {
      fireEvent.submit(form);
    });
    const finish = settle;
    return {
      form,
      end: (outcome: Connection | Error = saved) =>
        act(async () => finish(outcome)),
    };
  }
  return {
    ...(await submit()),
    saved,
    saveAgain: submit,
    show: (shown: Connection | null, id?: string) =>
      view.rerender(page(shown, id)),
  };
}

it.each([IDENTITY, BACKEND])(
  "keeps the $name panel and its confirmation when the saved row arrives first",
  async (kind) => {
    const { form, saved, end, show } = await startSave(kind);
    show(saved);
    expect(form.isConnected).toBe(true);
    await end();
    const mark = { name: kind.confirmation };
    expect(screen.getByRole("img", mark)).toBeTruthy();
    expect(form.isConnected).toBe(true);

    show(connection(kind.providerId, "another"));
    expect(form.isConnected).toBe(false);
    expect(screen.queryByRole("img", mark)).toBeNull();
  },
);

it.each([IDENTITY, BACKEND])(
  "replaces the $name panel when someone leaves during its save",
  async (kind) => {
    const earlier = connection(kind.providerId, "earlier");
    const edited = await startSave(kind, earlier);
    edited.show(null);
    expect(edited.form.isConnected).toBe(false);
    await edited.end();
    expect(screen.queryByRole("img", { name: kind.confirmation })).toBeNull();
    cleanup();

    const added = await startSave(kind);
    added.show(null, kind.otherId);
    expect(added.form.isConnected).toBe(false);
    await added.end();
    expect(screen.queryByRole("img", { name: kind.confirmation })).toBeNull();
  },
);

it.each([IDENTITY, BACKEND])(
  "holds the $name panel for its own save when an earlier one ends",
  async (kind) => {
    const first = await startSave(kind);
    first.show(null, kind.otherId);
    const second = await first.saveAgain();
    await first.end();
    first.show(connection(kind.otherId, "second-one"), kind.otherId);
    expect(second.form.isConnected).toBe(true);
    await second.end(connection(kind.otherId, "second-one"));
    expect(second.form.isConnected).toBe(true);
    expect(screen.getByRole("img", { name: kind.confirmation })).toBeTruthy();
  },
);

it.each([IDENTITY, BACKEND])(
  "shows a failed $name save, then lets another connection replace it",
  async (kind) => {
    const { form, end, show } = await startSave(kind);
    await end(new Error("Refused"));
    expect(screen.getAllByRole("img", { name: "Refused" })).not.toHaveLength(0);
    expect(form.isConnected).toBe(true);
    show(connection(kind.providerId, "another"));
    expect(form.isConnected).toBe(false);
  },
);
