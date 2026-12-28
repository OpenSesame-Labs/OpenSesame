/** @vitest-environment jsdom */
import {
  captureInviteFromPage,
  resetCapturedInviteForTests,
  returnCapturedInvite,
  takeCapturedInvite,
  watchInviteArrivals,
} from "@opensesame/app-core/lib/join/invite.js";
import { liveValue } from "@opensesame/app-core/lib/live/link.js";
import { listNotices } from "@opensesame/app-core/lib/notices.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useJoinRoad } from "./JoinRoad.js";

/** An invite an opening vault displaced can come back after the next lock. */

const invite = (letter: string) => ({
  kind: "invite" as const,
  invite: { token: `osc_dlg_offer.${letter.repeat(40)}`, endpoint: null },
});
const waiting = () =>
  listNotices().some((notice) => notice.title === "An invite is waiting");
const comesBack = (letter: string) =>
  act(() => returnCapturedInvite(invite(letter), Promise.resolve(true)));

let status: "locked" | "unlocked" = "locked";
const watchers = new Set<() => void>();
function setStatus(next: typeof status) {
  act(() => {
    status = next;
    for (const watcher of [...watchers]) watcher();
  });
}
const close = async () =>
  fireEvent.click(await screen.findByRole("button", { name: "Close" }));
const shown = async () =>
  (await screen.findByLabelText<HTMLInputElement>("Invite link")).value;

function Lock() {
  const join = useJoinRoad();
  return (
    join.screen ?? (
      <button type="button" onClick={join.open}>
        the lock screen
      </button>
    )
  );
}
const show = () =>
  render(
    <MemoryRouter>
      <Lock />
    </MemoryRouter>,
  );

beforeEach(() => {
  status = "locked";
  watchers.clear();
  const real = vaultStore.getSnapshot();
  const as = { locked: real, unlocked: real };
  as.locked = { ...real, status: "locked" };
  as.unlocked = { ...real, status: "unlocked" };
  vi.spyOn(vaultStore, "getSnapshot").mockImplementation(() => as[status]);
  vi.spyOn(vaultStore, "subscribe").mockImplementation((watcher) => {
    watchers.add(watcher);
    return () => watchers.delete(watcher);
  });
});
afterEach(() => {
  cleanup();
  resetCapturedInviteForTests();
  vi.restoreAllMocks();
});

it("opens on a lock screen that is already showing", async () => {
  show();
  await comesBack("a");
  expect(screen.queryByText("the lock screen")).toBeNull();
  expect(waiting()).toBe(false);
  expect(takeCapturedInvite()).toBeNull();
});

it("waits while the vault is open, and opens if it locks before the reveal ends", async () => {
  status = "unlocked";
  show();
  await comesBack("a");
  expect(screen.getByText("the lock screen")).toBeTruthy();
  expect(waiting()).toBe(true);
  setStatus("locked");
  expect(await shown()).toBe(invite("a").invite.token);
  expect(waiting()).toBe(false);
});

it("keeps two that come back before the screen has drawn the first", async () => {
  show();
  await act(async () => {
    await Promise.all([
      returnCapturedInvite(invite("a"), Promise.resolve(true)),
      returnCapturedInvite(invite("b"), Promise.resolve(true)),
    ]);
  });
  expect(await shown()).toBe(invite("a").invite.token);
  await close();
  expect(await shown()).toBe(invite("b").invite.token);
});

it("does not reopen the invite just closed when a copy of it came back", async () => {
  show();
  await comesBack("a");
  await comesBack("a");
  await close();
  expect(screen.getByText("the lock screen")).toBeTruthy();
  expect(waiting()).toBe(false);
});

it("opens a pasted Host invite after a live link was closed", async () => {
  watchInviteArrivals();
  const paste = (hash: string) =>
    act(async () => {
      window.history.replaceState(null, "", `/${hash}`);
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
  const link = {
    admission: "open" as const,
    owner: "A".repeat(87),
    secret: "A".repeat(43),
    routes: null,
  };
  show();
  await paste(`#live=${liveValue(link)}`);
  expect(screen.queryByText("the lock screen")).toBeNull();
  await close();
  await paste(`#token=${invite("a").invite.token}`);
  expect(await shown()).toBe(invite("a").invite.token);
});

it("does not replace a join already on screen, and opens when that one closes", async () => {
  show();
  await comesBack("b");
  await comesBack("a");
  expect(await shown()).toBe(invite("b").invite.token);
  expect(waiting()).toBe(true);
  await close();
  expect(await shown()).toBe(invite("a").invite.token);
  expect(waiting()).toBe(false);
  await close();
  expect(screen.getByText("the lock screen")).toBeTruthy();
});

it("hands back the invite typed over a leaked link, and says nothing false", async () => {
  resetCapturedInviteForTests();
  window.history.replaceState(null, "", `/?token=${invite("b").invite.token}`);
  captureInviteFromPage();
  show();
  fireEvent.change(await screen.findByLabelText("Invite link"), {
    target: { value: invite("a").invite.token },
  });
  setStatus("unlocked");
  // Whether it still opens is a digest and a storage read away.
  await waitFor(() => expect(waiting()).toBe(true));
  expect(listNotices()).toHaveLength(1);
  setStatus("locked");
  expect(await shown()).toBe(invite("a").invite.token);
});

it("closes an invite typed over the one that opened, its late copy included", async () => {
  let answer: (opens: boolean) => void = () => {};
  show();
  const late = returnCapturedInvite(
    invite("a"),
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  await comesBack("b");
  fireEvent.change(await screen.findByLabelText("Invite link"), {
    target: { value: invite("a").invite.token },
  });
  await close();
  answer(true);
  await act(() => late);
  expect(screen.getByText("the lock screen")).toBeTruthy();
});
