import { readLocalDirectory } from "@opensesame/app-core/lib/local-directory.js";
import { localRequestFixture } from "@opensesame/app-core/lib/local-request.fixture.js";
import { signInLocalIdentity } from "@opensesame/app-core/lib/local-sessions.js";
import { listLocalShares } from "@opensesame/app-core/lib/local-share-grants.js";
import { lockAllTombs } from "@opensesame/app-core/lib/vfs.js";
import { registerTutorialRealm } from "@opensesame/app-core/tutorial/registry/optional-tutorials.test-support.js";
/** @vitest-environment jsdom */
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { LocalRequestsPanel } from "./LocalRequestsPanel.js";
import { LocalSharePanel } from "./LocalSharePanel.js";
import { renderAccess as render } from "./workspace-test-support.js";

const identity = () => screen.getByLabelText("Identity");
const identityOption = (name: string) =>
  within(identity()).queryByRole("option", { name });
function pickIdentity(name: string) {
  const select = identity();
  return userEvent.selectOptions(
    select,
    within(select).getByRole("option", { name }),
  );
}

// The share + and its form are the Access walkthrough's targets, which the
// access capability declares when it activates.
beforeAll(registerTutorialRealm);

beforeEach(() => {
  vi.stubGlobal("Uint8Array", new TextEncoder().encode("").constructor);
  vi.stubGlobal("ArrayBuffer", new TextEncoder().encode("").buffer.constructor);
});
afterEach(() => {
  cleanup();
  lockAllTombs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const grantsPath = "/access?view=grants#identity-shares";
const button = (name: string) => screen.getByRole("button", { name });
function waitForGrant(grant: HTMLElement) {
  return waitFor(() =>
    expect(grant instanceof HTMLButtonElement && !grant.disabled).toBe(true),
  );
}

async function panel(tomb: string, path?: string) {
  render(<LocalSharePanel tomb={tomb} />, path);
  const grant = button("Grant identity share");
  await waitForGrant(grant);
  return grant;
}

async function personGrant(path?: string) {
  const { tomb } = await localRequestFixture();
  const grant = await panel(tomb, path);
  await userEvent.click(grant);
  await waitFor(identity);
  return { tomb, grant };
}

async function requestAgent(path?: string) {
  const fixture = await localRequestFixture();
  await fixture.change({ action: "create", kind: "agent", name: "Helper" });
  await signInLocalIdentity(fixture.tomb, fixture.personId);
  const grant = await panel(fixture.tomb, path);
  await userEvent.click(grant);
  await screen.findByLabelText("Identity");
  await waitFor(() => expect(identityOption("Helper")).toBeTruthy());
  await pickIdentity("Helper");
  await userEvent.click(button("Request approval"));
  return { grant, tomb: fixture.tomb };
}

async function approve(tomb: string, name: string) {
  await waitFor(() =>
    expect(screen.getByRole("img", { name: "Awaiting approval" })).toBeTruthy(),
  );
  const principal = (await readLocalDirectory(tomb)).entries.find(
    (row) => row.name === name,
  );
  const shared = async () => {
    const shares = await listLocalShares(tomb);
    return shares.some((share) => share.principalId === principal?.id);
  };
  expect(await shared()).toBe(false);
  await userEvent.click(button(`Approve ${name}`));
  await waitFor(async () => expect(await shared()).toBe(true));
}

it("shares a vault with a person from the grants command", async () => {
  const { grant } = await personGrant(grantsPath);
  await userEvent.selectOptions(screen.getByLabelText("Resource"), "Vault");
  await userEvent.selectOptions(screen.getByLabelText("Policy"), "Open");
  await userEvent.selectOptions(screen.getByLabelText("Duration"), "1 hour");
  await userEvent.click(button("Grant"));
  await waitFor(() =>
    expect(screen.getByRole("heading", { name: /→ / })).toBeTruthy(),
  );
  await waitForGrant(grant);
});

it("offers a new application and grants it a vault", async () => {
  const fixture = await localRequestFixture();
  const grant = await panel(fixture.tomb, grantsPath);
  await fixture.change({
    action: "create",
    kind: "application",
    name: "Payroll",
  });
  await signInLocalIdentity(fixture.tomb, fixture.personId);
  await waitFor(() => expect(grant).toHaveProperty("disabled", false));
  await userEvent.click(grant);
  await screen.findByLabelText("Identity");
  await waitFor(() => {
    expect(identityOption("Payroll")).toBeTruthy();
    expect(identityOption("Test application")).toBeTruthy();
  });
  const resource = within(screen.getByLabelText("Resource"));
  for (const name of ["Folder", "Item"])
    expect(resource.getByRole("option", { name })).toBeTruthy();
  await pickIdentity("Payroll");
  await userEvent.selectOptions(screen.getByLabelText("Resource"), "Vault");
  await userEvent.click(button("Request approval"));
  await approve(fixture.tomb, "Payroll");
});

it("asks twice before revoking an active share", async () => {
  const { tomb } = await personGrant();
  await userEvent.click(button("Grant"));
  await waitFor(() => expect(button("Revoke")).toBeTruthy());
  await userEvent.click(button("Revoke"));
  expect(button("Confirm revoke")).toBeTruthy();
  expect((await listLocalShares(tomb)).length).toBe(1);
  await userEvent.click(button("Confirm revoke"));
  await waitFor(async () =>
    expect((await listLocalShares(tomb)).length).toBe(0),
  );
});

it("lists a pending agent grant on the requests tab", async () => {
  const { tomb } = await requestAgent();
  cleanup();
  render(
    <LocalRequestsPanel tomb={tomb} />,
    "/access?view=requests#local-requests",
  );
  await screen.findByRole("treeitem", { name: /Helper →/ });
});

it("asks for approval before an agent share is active", async () => {
  const { tomb, grant } = await requestAgent(grantsPath);
  await approve(tomb, "Helper");
  await waitForGrant(grant);
});
