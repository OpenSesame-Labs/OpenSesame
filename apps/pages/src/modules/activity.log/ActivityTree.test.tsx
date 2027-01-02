import { deferred } from "@opensesame/app-core/lib/__tests__/deferred.js";
import type { ActivityEvent } from "@opensesame/app-core/lib/activity-log.js";
import * as activityLog from "@opensesame/app-core/lib/activity-log.js";
import { defaultPrefs } from "@opensesame/app-core/lib/vault/prefs.js";
import type { VaultState } from "@opensesame/app-core/lib/vault/store.js";
/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { setRailCursor } from "../../components/rail-cursor.js";
import { commitToConsumer, liveSearch } from "../../lib/command-bar/search.js";
import { standInPrompt } from "../../lib/command-bar/search.test-support.js";
import { LISTING_PAGE_SIZE } from "../../lib/listing-page.js";
import { vaultHooksSeams } from "../../lib/vault/hooks.js";
import { ActivitySection } from "../../sections/ActivitySection.js";
import * as listing from "../../sections/activity/activity-listing.js";
import { useActivityEvents } from "../../sections/activity/use-activity.js";
import { ActivityTree } from "./ActivityTree.js";

const originalVault = vaultHooksSeams.useVault;

function unlocked(tomb = "personal"): VaultState {
  return {
    status: "unlocked",
    tomb,
    guest: false,
    header: null,
    items: [],
    folders: [],
    prefs: defaultPrefs,
    lockedOutUntil: null,
    failedAttempts: 0,
    awaitingSecondStep: false,
    durable: true,
  };
}

/** 30 events, newest first; every third is a settings change. */
const EVENTS: ActivityEvent[] = Array.from({ length: 30 }, (_, index) => {
  const settings = index % 3 === 0;
  return {
    ...event(`event-${index}`),
    occurredAt: new Date(Date.UTC(2026, 8, 1, 10, 0, 30 - index)).toISOString(),
    category: settings ? "settings" : "vault",
    type: settings ? "settings.updated" : "vault.unlocked",
    summary: `${settings ? "Settings updated" : "Vault unlocked"} ${String(index).padStart(2, "0")}`,
  };
});

let prompt: ReturnType<typeof standInPrompt>;
function prepareActivity() {
  prompt = standInPrompt();
  onTestFinished(prompt.stop);
  vaultHooksSeams.useVault = () => unlocked();
  vi.spyOn(activityLog, "listActivityEvents").mockResolvedValue(EVENTS);
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vaultHooksSeams.useVault = originalVault;
  listing.resetActivityListing();
  setRailCursor(null);
});

/** Stands in for a link followed from elsewhere in the app. */
function FollowLink() {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate("/activity/event-1")}>
      Follow link
    </button>
  );
}

function renderActivity(path = "/activity") {
  prepareActivity();
  return render(
    <MemoryRouter initialEntries={[path]}>
      <FollowLink />
      <nav aria-label="Rail">
        <div role="tree">
          <ActivityTree pathname="/activity" />
        </div>
      </nav>
      <main>
        <Routes>
          <Route path="/activity" element={<ActivitySection />} />
          <Route path="/activity/:eventId" element={<ActivitySection />} />
        </Routes>
      </main>
    </MemoryRouter>,
  );
}

function railLeaves(): string[] {
  const rail = screen.getByRole("navigation", { name: "Rail" });
  return within(rail)
    .getAllByRole("treeitem")
    .map((row) => row.getAttribute("aria-label") ?? row.textContent ?? "");
}

function pageRows(): HTMLElement[] {
  return within(screen.getByRole("main")).queryAllByRole("listitem");
}

async function searchMissing() {
  act(() => prompt.type("/? no such event"));
  const main = within(screen.getByRole("main"));
  expect(await main.findByText("No matching activity")).toBeTruthy();
}

it("lists the first page under the rail row and loads n more, like every subtree", async () => {
  renderActivity();
  await waitFor(() => expect(pageRows()).toHaveLength(LISTING_PAGE_SIZE));
  expect(railLeaves()).toHaveLength(LISTING_PAGE_SIZE + 1);
  expect(railLeaves().at(-1)).toBe("Load 12 more");
  expect(railLeaves()[0]).toBe("Settings updated 00");

  const rail = screen.getByRole("navigation", { name: "Rail" });
  fireEvent.click(within(rail).getByRole("treeitem", { name: "Load 12 more" }));
  expect(railLeaves()).toHaveLength(24 + 1);
  expect(pageRows()).toHaveLength(24);

  // The page's key advances the same listing.
  fireEvent.click(screen.getByRole("button", { name: "Load 6 more" }));
  await waitFor(() => expect(pageRows()).toHaveLength(30));
  expect(railLeaves()).toHaveLength(30);
  expect(screen.queryByRole("button", { name: /Load .* more/ })).toBeNull();
});

it("searches the log with /, narrowing the rail with the page", async () => {
  renderActivity();
  await waitFor(() => expect(pageRows()).toHaveLength(LISTING_PAGE_SIZE));

  // Search is typed in the status-line prompt; the page has no field of its own.
  expect(screen.queryByRole("button", { name: "Search activity" })).toBeNull();
  act(() => prompt.type("/? settings"));

  await waitFor(() => expect(pageRows()).toHaveLength(10));
  expect(railLeaves()).toHaveLength(10);
  expect(railLeaves().every((label) => label.startsWith("Settings"))).toBe(
    true,
  );

  await searchMissing();
  expect(
    within(screen.getByRole("navigation", { name: "Rail" })).getByText(
      "No matching activity",
    ),
  ).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
  await waitFor(() => expect(pageRows()).toHaveLength(LISTING_PAGE_SIZE));
  expect(
    screen.queryByRole("textbox", { name: "Search the activity log" }),
  ).toBeNull();
  expect(liveSearch()).toBeNull();
});

it("Enter in the prompt lands the keyboard on the first event, and stays in the field when none match", async () => {
  renderActivity();
  await waitFor(() => expect(pageRows()).toHaveLength(LISTING_PAGE_SIZE));
  act(() => prompt.type("/? settings"));
  await waitFor(() => expect(pageRows()).toHaveLength(10));
  expect(commitToConsumer()).toBe("took");
  expect(document.activeElement?.closest("li")?.textContent).toContain(
    "Settings updated",
  );
  const field = document.createElement("input");
  document.body.append(field);
  field.focus();
  await searchMissing();
  expect(commitToConsumer()).toBe("seen");
  expect(document.activeElement).toBe(field);
  field.remove();
});

it("a deep link past the first page grows the listing and opens the event", async () => {
  renderActivity("/activity/event-28");
  await waitFor(() => expect(pageRows()).toHaveLength(30));
  expect(document.getElementById("activity-event-28")).not.toBeNull();
  expect(
    screen.getByRole("heading", { level: 2, name: "Vault unlocked 28" }),
  ).toBeTruthy();
  expect(screen.getByText("vault.unlocked")).toBeTruthy();
  const rail = screen.getByRole("navigation", { name: "Rail" });
  const row = within(rail).getByRole("treeitem", {
    name: "Vault unlocked 28",
  });
  expect(row.getAttribute("aria-selected")).toBe("true");
});

it("a row opens that event's details", async () => {
  renderActivity();
  await waitFor(() => expect(pageRows()).toHaveLength(LISTING_PAGE_SIZE));
  fireEvent.click(screen.getByRole("link", { name: /Settings updated 00/ }));
  await waitFor(() =>
    expect(
      screen.getByRole("heading", { level: 2, name: "Settings updated 00" }),
    ).toBeTruthy(),
  );
  expect(screen.getByText("settings.updated")).toBeTruthy();
  expect(screen.getByText("info")).toBeTruthy();
});

it("a search typed on a selected row narrows the list and leaves the event open", async () => {
  renderActivity("/activity/event-1");
  await waitFor(() => expect(pageRows()).toHaveLength(LISTING_PAGE_SIZE));
  // event-1 is a vault event: "settings" hides it.
  act(() => prompt.type("/? settings"));
  await waitFor(() => expect(pageRows()).toHaveLength(10));
  expect(liveSearch()).toBe("settings");
});

it("a link to a row the search hides clears the search", async () => {
  renderActivity();
  await waitFor(() => expect(pageRows()).toHaveLength(LISTING_PAGE_SIZE));
  act(() => prompt.type("/? settings"));
  await waitFor(() => expect(pageRows()).toHaveLength(10));
  // A link to a vault event arrives while the search hides it.
  fireEvent.click(screen.getByRole("button", { name: "Follow link" }));
  await waitFor(() => expect(liveSearch()).toBeNull());
  expect(pageRows()).toHaveLength(LISTING_PAGE_SIZE);
  expect(document.getElementById("activity-event-1")).not.toBeNull();
});

it("an old hash link opens that event", async () => {
  renderActivity("/activity#activity-event-1");
  await waitFor(() =>
    expect(
      screen.getByRole("heading", { level: 2, name: "Vault unlocked 01" }),
    ).toBeTruthy(),
  );
  expect(screen.getByText("vault.unlocked")).toBeTruthy();
});

it("an unknown event says it is not in this log", async () => {
  renderActivity("/activity/missing");
  await waitFor(() =>
    expect(
      screen.getByRole("heading", {
        level: 2,
        name: "That event is not in this log",
      }),
    ).toBeTruthy(),
  );
});

it("says so while locked, without reading the log", async () => {
  prepareActivity();
  vaultHooksSeams.useVault = () => ({ ...unlocked(), status: "locked" });
  render(
    <MemoryRouter initialEntries={["/activity"]}>
      <ActivityTree pathname="/activity" />
    </MemoryRouter>,
  );
  expect(screen.getByText("Locked")).toBeTruthy();
  expect(activityLog.listActivityEvents).not.toHaveBeenCalled();
});

function event(
  id: string,
  summary = id,
  extra: Partial<ActivityEvent> = {},
): ActivityEvent {
  return {
    id,
    summary,
    occurredAt: "2026-09-01T10:00:00.000Z",
    category: "vault",
    type: "vault.unlocked",
    outcome: "info",
    targetType: null,
    targetId: null,
    metadata: {},
    ...extra,
  };
}

function readAcrossVaults(first: Promise<ActivityEvent[]>) {
  const second = deferred<ActivityEvent[]>();
  vi.spyOn(activityLog, "listActivityEvents").mockImplementation((tomb) => {
    if (tomb === "vault-a") return first;
    if (tomb === "vault-b") return second.promise;
    throw new Error("Unexpected vault");
  });
  let current = "vault-a";
  vaultHooksSeams.useVault = () => unlocked(current);
  const { result, rerender } = renderHook(useActivityEvents);
  const ids = () => result.current.events?.map((row) => row.id);
  function switchVault() {
    current = "vault-b";
    rerender();
  }
  async function finishSecond() {
    await act(async () => second.resolve([event("b-1")]));
    await waitFor(() => expect(ids()).toEqual(["b-1"]));
  }
  return { result, ids, switchVault, finishSecond };
}

it("a slow read from the vault before a switch never lands on the new one", async () => {
  const first = deferred<ActivityEvent[]>();
  const log = readAcrossVaults(first.promise);
  expect(log.result.current.events).toBeNull();
  log.switchVault();
  await log.finishSecond();
  await act(async () => first.resolve([event("a-1")]));
  expect(log.result.current.tomb).toBe("vault-b");
  expect(log.ids()).toEqual(["b-1"]);
  expect(log.result.current.busy).toBe(false);
});

it("shows nothing from the previous vault while the new one's read is pending", async () => {
  const log = readAcrossVaults(Promise.resolve([event("a-1")]));
  await waitFor(() => expect(log.ids()).toEqual(["a-1"]));
  log.switchVault();
  expect(log.result.current.tomb).toBe("vault-b");
  expect(log.result.current.events).toBeNull();
  await log.finishSecond();
});

describe("activity listing", () => {
  it("searches what the row shows, case-insensitively, in log order", () => {
    const events = [
      event("a", "Vault unlocked"),
      event("b", "Settings updated", {
        category: "settings",
        type: "settings.updated",
      }),
      event("c", "Connection created", {
        category: "connection",
        type: "connection.created",
        targetId: "conn-42",
      }),
    ];
    const ids = (query: string) =>
      listing.filterActivity(events, query).map((row) => row.id);
    expect(ids("")).toEqual(["a", "b", "c"]);
    expect(ids("  SETTINGS ")).toEqual(["b"]);
    expect(ids("conn-42")).toEqual(["c"]);
    expect(listing.filterActivity(events, "nothing")).toEqual([]);
  });

  it("links a row to that event's details", () => {
    expect(listing.activityHref("a b")).toBe("/activity/a%20b");
    expect(listing.activityIdFromPath("/activity/a%20b")).toBe("a b");
    expect(listing.activityIdFromPath("/activity")).toBeNull();
    expect(listing.activityIdFromPath("/activity/a/b")).toBeNull();
    expect(listing.activityRowId("a b")).toBe("activity-a b");
    expect(listing.activityIdFromHash("#activity-a%20b")).toBe("a b");
    expect(listing.activityIdFromHash("#activity-")).toBeNull();
    expect(listing.activityIdFromHash("#log")).toBeNull();
  });

  it("pages by the shared step, and a new search starts at one page", () => {
    expect(listing.activityListing("t").limit).toBe(LISTING_PAGE_SIZE);
    listing.showMoreActivity("t");
    expect(listing.activityListing("t").limit).toBe(LISTING_PAGE_SIZE * 2);
    listing.setActivityQuery("t", "Vault");
    const page = { tomb: "t", query: "vault", limit: LISTING_PAGE_SIZE };
    expect(listing.activityListing("t")).toEqual(page);
  });

  it("grows to reveal a deep-linked row and never shrinks for one", () => {
    listing.revealActivity("t", LISTING_PAGE_SIZE * 2 + 1);
    expect(listing.activityListing("t").limit).toBe(LISTING_PAGE_SIZE * 3);
    listing.revealActivity("t", 0);
    expect(listing.activityListing("t").limit).toBe(LISTING_PAGE_SIZE * 3);
  });

  it("belongs to one tomb: another reads the defaults, stably", () => {
    listing.setActivityQuery("personal", "vault");
    listing.showMoreActivity("personal");
    const other = listing.activityListing("project");
    expect(other).toEqual({
      tomb: "project",
      query: "",
      limit: LISTING_PAGE_SIZE,
    });
    expect(listing.activityListing("project")).toBe(other);
    expect(listing.activityListing("personal").query).toBe("vault");
  });
});
