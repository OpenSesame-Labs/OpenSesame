import { localRequestFixture } from "@opensesame/app-core/lib/local-request.fixture.js";
import { revokeLocalIdentitySession } from "@opensesame/app-core/lib/local-sessions.js";
/** @vitest-environment jsdom */
import {
  createLocalShare,
  revokeLocalShare,
} from "@opensesame/app-core/lib/local-share-grants.js";
import { lockAllTombs } from "@opensesame/app-core/lib/vfs.js";
import type { VaultItem } from "@opensesame/vault-core";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ItemAccess } from "./ItemAccess.js";
import { makeNote } from "./section-items.test-support.js";
import {
  sharedItemsSeams,
  useItemSharing,
  useSharedItems,
} from "./use-shared-items.js";

const NO_ITEMS: readonly VaultItem[] = [];

function Probe({
  tomb,
  items = NO_ITEMS,
}: {
  tomb: string;
  items?: readonly VaultItem[];
}) {
  const shared = useSharedItems(tomb, items);
  return (
    <output data-testid="shared">
      {[...shared]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(
          ([id, mark]) =>
            `${id}:${mark.outgoing}:${mark.incoming
              .map((person) => person.name)
              .join("+")}`,
        )
        .join(",")}
    </output>
  );
}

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

it("counts standing item grants and reloads when the ledger changes", async () => {
  const fixture = await localRequestFixture();
  render(<Probe tomb={fixture.tomb} />);
  await waitFor(() =>
    expect(screen.getByTestId("shared").textContent).toBe(""),
  );

  await act(async () => {
    await createLocalShare(fixture.tomb, {
      principalId: "local_bob",
      resourceKind: "item",
      resourceId: "item-1",
      resourceLabel: "Work / API key",
      policy: "read",
      durationSeconds: 3600,
    });
  });
  await waitFor(() =>
    expect(screen.getByTestId("shared").textContent).toBe("item-1:1:"),
  );

  let secondShareId = "";
  await act(async () => {
    const shares = await createLocalShare(fixture.tomb, {
      principalId: "local_bob",
      resourceKind: "item",
      resourceId: "item-2",
      resourceLabel: "Work / Other key",
      policy: "read",
      durationSeconds: 3600,
    });
    secondShareId =
      shares.find((share) => share.resourceId === "item-2")?.id ?? "";
  });
  await waitFor(() =>
    expect(screen.getByTestId("shared").textContent).toBe(
      "item-1:1:,item-2:1:",
    ),
  );

  await act(async () => {
    await revokeLocalShare(fixture.tomb, secondShareId);
  });
  await waitFor(() =>
    expect(screen.getByTestId("shared").textContent).toBe("item-1:1:"),
  );
});

it("names people who shared an item with the current actor", async () => {
  const fixture = await localRequestFixture();
  const actor = vi
    .spyOn(sharedItemsSeams, "actor")
    .mockResolvedValue("local_bob");
  await act(async () => {
    await createLocalShare(fixture.tomb, {
      principalId: "local_bob",
      resourceKind: "item",
      resourceId: "item-shared",
      resourceLabel: "Work / Shared key",
      policy: "read",
      durationSeconds: 3600,
    });
  });
  render(<Probe tomb={fixture.tomb} />);
  await waitFor(() =>
    expect(screen.getByTestId("shared").textContent).toBe(
      "item-shared:0:Test person",
    ),
  );
  actor.mockRestore();
});

it("marks items reached through a folder share", async () => {
  const fixture = await localRequestFixture();
  const note = makeNote({ id: "note-in-folder", folderId: "folder-work" });
  const actor = vi
    .spyOn(sharedItemsSeams, "actor")
    .mockResolvedValue("local_bob");
  await act(async () => {
    await createLocalShare(fixture.tomb, {
      principalId: "local_bob",
      resourceKind: "folder",
      resourceId: "folder-work",
      resourceLabel: "Work",
      policy: "read",
      durationSeconds: 3600,
    });
  });
  render(<Probe tomb={fixture.tomb} items={[note]} />);
  await waitFor(() =>
    expect(screen.getByTestId("shared").textContent).toBe(
      "note-in-folder:0:Test person",
    ),
  );
  actor.mockRestore();
});

it("counts one recipient across policies and lets an operator revoke each grant", async () => {
  const fixture = await localRequestFixture();
  const item = makeNote({ id: "note" });
  const items = [item];
  const grant = {
    principalId: "local_bob",
    resourceKind: "vault" as const,
    resourceId: fixture.tomb,
    resourceLabel: "Personal",
    durationSeconds: 3600,
  };
  await createLocalShare(fixture.tomb, { ...grant, policy: "open" });
  await createLocalShare(fixture.tomb, { ...grant, policy: "items" });
  await createLocalShare(fixture.tomb, {
    ...grant,
    principalId: fixture.personId,
    policy: "open",
  });
  function Detail() {
    const { state, marks } = useItemSharing(fixture.tomb, items);
    return (
      <>
        <output>{marks.get(item.id)?.outgoing}</output>
        <ItemAccess state={state ? { ...state } : state} item={item} />
      </>
    );
  }
  const view = render(<Detail />);
  fireEvent.click(
    await screen.findByText("Manage access · 3 active permissions"),
  );
  expect(screen.getByRole("status").textContent).toBe("1");
  expect(screen.getAllByText("local_bob")).toHaveLength(2);
  expect(screen.getByText("Test person (you)")).toBeTruthy();
  for (const count of [2, 1]) {
    const buttons = await screen.findAllByRole("button", { name: "Revoke" });
    const button = buttons[0];
    if (!button) throw new Error("Missing revoke control");
    button.focus();
    fireEvent.click(button);
    view.rerender(<Detail />);
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Confirm revoke" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    const restored = screen.getAllByRole("button", { name: "Revoke" })[0];
    expect(document.activeElement).toBe(restored);
    if (!restored) throw new Error("Missing restored control");
    fireEvent.click(restored);
    expect(screen.getByText(/every item in this vault/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Confirm revoke" }));
    await screen.findByText(new RegExp(`Manage access · ${count} active`));
    expect(document.activeElement?.tagName).toBe("SUMMARY");
    expect(screen.getByRole("status").textContent).toBe(String(count - 1));
  }
  expect(screen.queryByText("local_bob")).toBeNull();
});

it("tells only a person who cannot revoke that revoking needs an operator", async () => {
  const fixture = await localRequestFixture();
  const item = makeNote({ id: "note" });
  const items = [item];
  await createLocalShare(fixture.tomb, {
    principalId: "local_bob",
    resourceKind: "vault",
    resourceId: fixture.tomb,
    resourceLabel: "Personal",
    policy: "open",
    durationSeconds: 3600,
  });
  const message = "Only operators can revoke permissions.";
  const seen: boolean[] = [];
  function Detail() {
    const { state } = useItemSharing(fixture.tomb, items);
    return <ItemAccess state={state} item={item} />;
  }
  const watch = new MutationObserver(() =>
    seen.push(screen.queryByText(message) !== null),
  );
  watch.observe(document.body, { childList: true, subtree: true });

  render(<Detail />);
  await screen.findByRole("button", { name: "Revoke", hidden: true });
  watch.disconnect();
  expect(seen.length).toBeGreaterThan(1);
  expect(seen).not.toContain(true);
  cleanup();

  // Someone who signed in here and was signed out no longer administers access.
  await revokeLocalIdentitySession(fixture.tomb, fixture.session.id);
  render(<Detail />);
  expect(await screen.findByText(message)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Revoke", hidden: true })).toBe(
    null,
  );
});
