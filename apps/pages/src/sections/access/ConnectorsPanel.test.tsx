import {
  connectRoadSeams,
  resetConnectRoadSeams,
} from "@opensesame/app-core/lib/connect-roads.js";
import { connectionSeams } from "@opensesame/app-core/lib/connections.js";
import {
  clearPendingConnectorDirectory,
  connectorDirectorySeams,
  syncConnectorDirectory,
} from "@opensesame/app-core/lib/connector-directory.js";
import { kvDelete } from "@opensesame/app-core/lib/kv.js";
import { localRequestFixture } from "@opensesame/app-core/lib/local-request.fixture.js";
import { signInLocalIdentity } from "@opensesame/app-core/lib/local-sessions.js";
import {
  createLocalShare,
  listLocalShares,
} from "@opensesame/app-core/lib/local-share-grants.js";
import { listPendingShares } from "@opensesame/app-core/lib/local-share-grants-approvals.js";
import type { DirectoryConnection } from "@opensesame/app-core/lib/nango-directory.js";
import { lockAllTombs } from "@opensesame/app-core/lib/vfs.js";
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
import { ConnectorsPanel } from "./ConnectorsPanel.js";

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
  id: "2",
  connectionId: "acme",
  integrationId: "slack",
  provider: "slack",
  displayName: "Slack",
  endUser: null,
  createdAt: null,
  errors: 1,
};

beforeEach(() => {
  vi.stubGlobal("Uint8Array", new TextEncoder().encode("").constructor);
  vi.stubGlobal("ArrayBuffer", new TextEncoder().encode("").buffer.constructor);
  vi.spyOn(connectorDirectorySeams, "listDirectory").mockResolvedValue({
    integrations: [],
    connections: [github, slack],
  });
  // Nothing configured on the Connections page: these rows are the directory's.
  vi.spyOn(connectionSeams, "listConnections").mockResolvedValue([]);
});

afterEach(() => {
  resetConnectRoadSeams();
  cleanup();
  clearPendingConnectorDirectory();
  kvDelete("connector-directory.v1");
  lockAllTombs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Two connectors imported from a directory (on the Connections page). */
async function seeded() {
  const fixture = await localRequestFixture();
  await syncConnectorDirectory({
    endpoint: "https://api.nango.dev",
    key: "sk-env",
    tomb: fixture.tomb,
  });
  return fixture;
}

const githubLabel = "GitHub · octo@example.com";
const addLabel = "Add connector access";
const empty = () =>
  screen.findByRole("heading", { name: "No connector access" });
const button = (
  name: string | RegExp,
  scope: Pick<typeof screen, "getByRole"> = screen,
) => scope.getByRole<HTMLButtonElement>("button", { name });
const click = userEvent.click;
const group = (name: string | RegExp) =>
  within(screen.getByRole("group", { name }));
const closed = () =>
  expect(screen.queryByRole("group", { name: addLabel })).toBeNull();
function focus(target: () => HTMLElement) {
  return waitFor(() => expect(document.activeElement).toBe(target()));
}

async function add({ tomb }: { tomb: string }) {
  mount(tomb);
  await click(await screen.findByRole("button", { name: addLabel }));
  const choices = within(
    screen.getByRole("list", { name: "Choose a connector" }),
  );
  return { tomb, choices };
}
/** Open the existing GitHub grant for Test person. */
async function granted() {
  const { tomb, personId } = await seeded();
  await createLocalShare(tomb, {
    principalId: personId,
    resourceKind: "connection",
    resourceId: "nango:github/octocat",
    resourceLabel: githubLabel,
    policy: "use",
    durationSeconds: 3600,
  });
  mount(tomb);
  await screen.findByRole("heading", { name: githubLabel });
  return { row: accessRow(), tomb };
}

function mount(tomb: string) {
  const route =
    "/access?view=connectors#local-connectors/nango%3Agithub%2Foctocat";
  render(
    <MemoryRouter initialEntries={[route]}>
      <ConnectorsPanel tomb={tomb} />
    </MemoryRouter>,
  );
}

function accessRow(name = githubLabel) {
  const list = screen.getByRole("region", { name: "Connector access" });
  const heading = within(list).getByRole("heading", { name });
  const item = heading.closest<HTMLElement>(".detail");
  if (!item) throw new Error(`${name} is not in a row`);
  return within(item);
}

it("lists access, not connectors: only the connector someone holds a grant on", async () => {
  const { row } = await granted();
  // Slack is known (imported) but nobody holds it: it is not listed.
  expect(screen.queryByRole("heading", { name: "Slack" })).toBeNull();
  // Health is a StatusMark glyph whose sentence is its accessible name.
  expect(row.getByRole("img", { name: "Authorized" })).toBeTruthy();
  expect(row.getByText("Test person")).toBeTruthy();
  expect(row.getByText("1 bound")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("never asks for a directory, a key or a sync: that is the Connections page's", async () => {
  mount((await seeded()).tomb);
  await empty();
  expect(screen.queryByLabelText("Directory endpoint")).toBeNull();
  expect(screen.queryByLabelText("Environment key")).toBeNull();
  const name = /sync connectors|import connectors|export connectors/i;
  expect(screen.queryByRole("button", { name })).toBeNull();
  expect(screen.queryByText(/api\.nango\.dev/)).toBeNull();
  expect(button(addLabel)).toBeTruthy();
});

it("Add offers the connectors this device knows; choosing one grants it and lists it", async () => {
  const { tomb, choices } = await add(await seeded());
  expect(button(/Slack/, choices)).toBeTruthy();
  await click(button(/GitHub · octo@example\.com/, choices));
  expect(document.activeElement).toBe(screen.getByLabelText("Identity"));
  await userEvent.selectOptions(screen.getByLabelText("Policy"), "Invoke");
  await userEvent.selectOptions(screen.getByLabelText("Duration"), "1 day");
  await click(button("Bind", group(/^Bind GitHub/)));
  await waitFor(closed);
  const row = accessRow();
  expect(row.getByText("Invoke")).toBeTruthy();
  expect(await listLocalShares(tomb)).toMatchObject([
    { resourceId: "nango:github/octocat", policy: "invoke" },
  ]);
  await focus(() => button("Bind", row));
});

it.each([
  [
    "offers a new application and binds the connector to it",
    "Test application",
  ],
  ["asks for approval before an agent is bound to a connector", "Helper"],
])("%s", async (_, name) => {
  const fixture = await seeded();
  const { tomb, personId, applicationId } = fixture;
  let principalId = applicationId;
  if (name === "Helper") {
    const { change } = fixture;
    const { entries } = await change({ action: "create", kind: "agent", name });
    const agent = entries.find((entry) => entry.kind === "agent");
    if (!agent) throw new Error("Missing agent");
    principalId = agent.id;
    await signInLocalIdentity(tomb, personId);
  }
  const { choices } = await add(fixture);
  await click(button(/^Slack/, choices));
  const identity = await screen.findByLabelText("Identity");
  await within(identity).findByRole("option", { name });
  await userEvent.selectOptions(identity, name);
  await click(button("Request approval", group(/^Bind Slack/)));
  await waitFor(() => {
    expect(screen.getByText("Approval requested.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Slack" })).toBeTruthy();
  });
  expect(await listLocalShares(tomb)).toHaveLength(0);
  const approve = () => button(`Approve ${name}`);
  await waitFor(async () => {
    expect(await listPendingShares(tomb)).toMatchObject([{ principalId }]);
    expect(approve()).toBeTruthy();
  });
  await click(approve());
  await screen.findByText("Grant approved.");
  await waitFor(async () => {
    expect(await listLocalShares(tomb)).toMatchObject([{ principalId }]);
  });
});

it("with nothing configured and Connections on, Add offers the way to configure a connector", async () => {
  connectRoadSeams.pagesOpen = () => true;
  const { choices } = await add(await localRequestFixture());
  expect(
    screen.getByRole("heading", { name: "No connectors configured" }),
  ).toBeTruthy();
  expect(choices.queryAllByRole("button")).toHaveLength(0);
  const link = choices.getByRole("link", { name: "New connector" });
  expect(link.getAttribute("href")).toBe("/connections#catalog");
});

it("with Connections off, Add leads to no page that is not there", async () => {
  const { choices } = await add(await localRequestFixture());
  expect(choices.queryAllByRole("link")).toHaveLength(0);
});

it("Escape closes the choices and returns the keyboard to Add", async () => {
  await add(await seeded());
  await click(button(/Slack/));
  await userEvent.keyboard("{Escape}");
  await waitFor(closed);
  await focus(() => button(addLabel));
});

it("revoking the last grant takes the connector off the access list", async () => {
  const { row, tomb } = await granted();
  await userEvent.click(row.getByRole("button", { name: "Revoke" }));
  await userEvent.click(row.getByRole("button", { name: "Confirm revoke" }));
  await screen.findByRole("heading", { name: "No connector access" });
  expect(await listLocalShares(tomb)).toHaveLength(0);
});

it("grants one more from a listed row, and returns the keyboard to its Bind on cancel", async () => {
  const { row } = await granted();
  await userEvent.click(row.getByRole("button", { name: "Bind" }));
  expect(document.activeElement).toBe(screen.getByLabelText("Identity"));
  // The form carries the verb while it is open; the row's Bind steps aside.
  expect(row.getAllByRole("button", { name: "Bind" })).toHaveLength(1);
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() =>
    expect(document.activeElement).toBe(
      row.getByRole("button", { name: "Bind" }),
    ),
  );
});

it("configures a granted connector: alias, disable, and bind defaults", async () => {
  const { row } = await granted();
  await userEvent.click(row.getByRole("button", { name: "Configure" }));
  const form = screen.getByRole("group", {
    name: "Configure GitHub · octo@example.com",
  });
  await userEvent.type(
    within(form).getByLabelText("Display name"),
    "CI mirror",
  );
  await userEvent.click(within(form).getByLabelText(/Enabled/));
  await userEvent.selectOptions(
    within(form).getByLabelText("Bind policy"),
    "Invoke",
  );
  await userEvent.click(within(form).getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(screen.queryByRole("group", { name: /^Configure/ })).toBeNull(),
  );
  const renamed = await waitFor(() => accessRow("CI mirror"));
  expect(await renamed.findByRole("img", { name: "Disabled" })).toBeTruthy();
  // A disabled connector refuses new grants, here and in the choices.
  expect(
    renamed.getByRole<HTMLButtonElement>("button", { name: "Bind" }).disabled,
  ).toBe(true);
  await userEvent.click(
    screen.getByRole("button", { name: "Add connector access" }),
  );
  expect(
    screen.getByRole<HTMLButtonElement>("button", { name: /CI mirror/ })
      .disabled,
  ).toBe(true);
});
