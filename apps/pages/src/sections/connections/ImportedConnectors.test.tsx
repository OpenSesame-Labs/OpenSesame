import {
  clearPendingConnectorDirectory,
  connectorDirectorySeams,
  readConnectorDirectory,
  syncConnectorDirectory,
} from "@opensesame/app-core/lib/connector-directory.js";
import { kvDelete } from "@opensesame/app-core/lib/kv.js";
import {
  localRequestFixture,
  resetLocalRequest,
  stubNodeArrays,
} from "@opensesame/app-core/lib/local-request.fixture.js";
import type { DirectoryConnection } from "@opensesame/app-core/lib/nango-directory.js";
import type { Flash } from "@opensesame/app-core/sections/connections/shared.js";
/** @vitest-environment jsdom */
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { vaultHooksSeams } from "../../lib/vault/hooks.js";
import { ConnectedPanel } from "./ConnectedPanel.js";
import { ConnectorImport } from "./ConnectorImport.js";
import { ImportedGroup, useImportedDirectory } from "./ImportedConnectors.js";
import { declareConnectionsTutorial } from "./tutorial.test-support.js";

const github: DirectoryConnection = {
  id: "1",
  connectionId: "octocat",
  integrationId: "github",
  provider: "github",
  displayName: "GitHub",
  endUser: "octo@example.com",
  createdAt: null,
  errors: 0,
};
const slack: DirectoryConnection = {
  ...github,
  id: "2",
  connectionId: "acme",
  integrationId: "slack",
  provider: "slack",
  displayName: "Slack",
  endUser: null,
  errors: 2,
};

const originalList = connectorDirectorySeams.listDirectory;
const originalVault = { ...vaultHooksSeams };
const endpoint = "https://api.nango.dev";
const key = "sk-env";

// Connected mounts the guide target contributed by connectors.external.
declareConnectionsTutorial();
beforeEach(stubNodeArrays);
afterEach(() => {
  cleanup();
  clearPendingConnectorDirectory();
  connectorDirectorySeams.listDirectory = originalList;
  Object.assign(vaultHooksSeams, originalVault);
  kvDelete("connector-directory.v1");
  resetLocalRequest();
});

function stubDirectory(...connections: DirectoryConnection[]) {
  connectorDirectorySeams.listDirectory = vi.fn(async () => ({
    integrations: [],
    connections: [...connections],
  }));
}

function expectDirectoryRequest() {
  expect(connectorDirectorySeams.listDirectory).toHaveBeenCalledWith(
    endpoint,
    key,
  );
}

async function mountImport() {
  stubDirectory({ ...github, endUser: null });
  const { tomb } = await localRequestFixture();
  Object.assign(vaultHooksSeams, {
    useVault: () => ({ tomb, status: "unlocked", items: [] }),
  });
  const callbacks = { onImported: vi.fn(), onClose: vi.fn(), onFlash: vi.fn() };
  render(<ConnectorImport tomb={tomb} {...callbacks} />);
  return { tomb, ...callbacks };
}

const button = (name: string | RegExp) =>
  screen.getByRole<HTMLButtonElement>("button", { name });

it("offers the sources and asks nothing until one is chosen", async () => {
  await mountImport();
  const sources = screen.getByRole("list", { name: "Import from" });
  expect(sources.querySelectorAll("button")).toHaveLength(2);
  expect(button(/Nango/)).toBeTruthy();
  expect(button(/Vercel Connect/)).toBeTruthy();
  expect(screen.queryByLabelText("Directory endpoint")).toBeNull();
  expect(screen.queryByLabelText("Vercel access token")).toBeNull();
});

it("imports a Nango directory's connectors into this vault", async () => {
  const { tomb, onImported } = await mountImport();
  await userEvent.click(button(/Nango/));
  await userEvent.type(screen.getByLabelText("Directory endpoint"), endpoint);
  await userEvent.type(screen.getByLabelText("Environment key"), key);
  await userEvent.click(button("Sync connectors"));
  await waitFor(() => expect(onImported).toHaveBeenCalledTimes(1));
  expectDirectoryRequest();
  const record = await readConnectorDirectory(tomb);
  expect(record?.connections.map((row) => row.connectionId)).toEqual([
    "octocat",
  ]);
});

it("asks for the Vercel Connect credential when Vercel Connect is chosen", async () => {
  await mountImport();
  await userEvent.click(button(/Vercel Connect/));
  expect(screen.getByLabelText("Vercel access token")).toBeTruthy();
  expect(button("Seal in vault").disabled).toBe(true);
  expect(screen.queryByLabelText("Directory endpoint")).toBeNull();
});

it("Escape closes the import", async () => {
  const { onClose } = await mountImport();
  await userEvent.click(button(/Nango/));
  await userEvent.keyboard("{Escape}");
  expect(onClose).toHaveBeenCalledTimes(1);
});

/** Connected as the page draws it: nothing live, the imported group after. */
function Page({
  tomb,
  onFlash,
}: {
  tomb: string;
  onFlash: (flash: Flash) => void;
}) {
  const imported = useImportedDirectory(tomb);
  return (
    <MemoryRouter>
      <ConnectedPanel
        connections={[]}
        providers={[]}
        loading={false}
        setupRequired={false}
        imported={
          imported.record ? (
            <ImportedGroup
              record={imported.record}
              busy={imported.busy}
              onResync={() => void imported.resync(onFlash)}
            />
          ) : null
        }
      />
    </MemoryRouter>
  );
}

async function renderDirectory(
  initial: "synced" | "empty",
  next?: DirectoryConnection[],
) {
  stubDirectory(github, slack);
  const { tomb } = await localRequestFixture();
  if (initial === "synced")
    await syncConnectorDirectory({ endpoint, key, tomb });
  if (next) stubDirectory(...next);
  const onFlash = vi.fn();
  render(<Page tomb={tomb} onFlash={onFlash} />);
  return onFlash;
}

it("lists the imported connectors under Connected, with their health, and not 'Nothing connected'", async () => {
  await renderDirectory("synced");
  const list = within(
    await screen.findByRole("list", { name: "Imported from api.nango.dev" }),
  );
  expect(
    list.getByRole("heading", { name: "GitHub · octo@example.com" }),
  ).toBeTruthy();
  expect(list.getByRole("img", { name: "Authorized" })).toBeTruthy();
  expect(list.getByRole("img", { name: "2 errors" })).toBeTruthy();
  expect(
    screen.getByText(/^api\.nango\.dev · 2 connectors · synced /),
  ).toBeTruthy();
  expect(
    screen.queryByRole("heading", { name: "Nothing connected" }),
  ).toBeNull();
});

it("imports again with the sealed key, and says how many came back", async () => {
  const onFlash = await renderDirectory("synced", [github]);
  await userEvent.click(
    await screen.findByRole("button", {
      name: "Import again from api.nango.dev",
    }),
  );
  await screen.findByText(/^api\.nango\.dev · 1 connector · synced /);
  expectDirectoryRequest();
  expect(onFlash).toHaveBeenCalledWith({
    tone: "ok",
    text: "1 connector imported from api.nango.dev.",
  });
});

it("draws nothing with nothing imported, and Connected says so", async () => {
  await renderDirectory("empty");
  await waitFor(() =>
    expect(
      screen.getByRole("heading", { name: "Nothing connected" }),
    ).toBeTruthy(),
  );
  expect(screen.queryByRole("list", { name: /Imported from/ })).toBeNull();
});
