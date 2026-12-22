/** @vitest-environment jsdom */
/** What `/live` holds ends with the sign-out, or with Close, for good. */
import {
  forgetWaitingInvite,
  resetCapturedInviteForTests,
  returnCapturedInvite,
  takeCapturedInvite,
} from "@opensesame/app-core/lib/join/invite.js";
import {
  type LiveLink,
  holdLiveLink,
} from "@opensesame/app-core/lib/live/link.js";
import { currentGuest } from "@opensesame/app-core/lib/live/session.js";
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
import { vaultHooksSeams } from "../../lib/vault/hooks.js";
import { LiveJoinRoute } from "./LiveJoinRoute.js";
import { clearJoinDraft, joinDraft, liveUiSeams } from "./live-hooks.js";
import type { JoinTrustFields } from "./live-join-trust.js";

const link: LiveLink = {
  admission: "open",
  owner: "A".repeat(87),
  secret: "A".repeat(43),
  routes: null,
};
const originalHooks = { ...vaultHooksSeams };
const original = { ...liveUiSeams };
const inHand = () => screen.queryByRole("img", { name: "Link in hand" });

function show() {
  render(
    <MemoryRouter>
      <LiveJoinRoute />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  resetCapturedInviteForTests();
  clearJoinDraft();
  Object.assign(vaultHooksSeams, {
    useVault: () => ({
      ...vaultStore.getSnapshot(),
      status: "unlocked" as const,
    }),
  });
});
afterEach(() => {
  cleanup();
  forgetWaitingInvite();
  Object.assign(liveUiSeams, original);
  Object.assign(vaultHooksSeams, originalHooks);
});

it("shows the next person neither the link nor what was typed", () => {
  holdLiveLink(link);
  show();
  expect(inHand()).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Your name"), {
    target: { value: "Casey" },
  });
  act(() => forgetWaitingInvite());
  expect(inHand()).toBeNull();
  expect(joinDraft).toMatchObject({ link: null, name: "" });
  cleanup();
  show();
  expect(inHand()).toBeNull();
});

it("starts no session for an ask that outlives the sign-out", async () => {
  let answer: (fields: JoinTrustFields) => void = () => {};
  liveUiSeams.joinTrust = () =>
    new Promise((resolve) => {
      answer = resolve;
    });
  const transport = vi.fn(original.transport);
  liveUiSeams.transport = transport;
  holdLiveLink(link);
  joinDraft.name = "Casey";
  show();
  fireEvent.click(screen.getByRole("button", { name: /^Ask to join/ }));
  act(() => forgetWaitingInvite());
  await act(async () =>
    answer({ blocked: "", peerTrustSignal: "", unverifiedManual: true }),
  );
  expect(transport).not.toHaveBeenCalled();
  expect(currentGuest()).toBeNull();
  expect(joinDraft.failed).toBe("");
});

it("takes over the copy that was waiting, so Close is the end of it", async () => {
  const live = { kind: "live" as const, link };
  holdLiveLink(link);
  await returnCapturedInvite(live, Promise.resolve(true));
  const waiting = () =>
    listNotices().some((notice) => notice.title === "An invite is waiting");
  expect(waiting()).toBe(true);
  show();
  expect(inHand()).toBeTruthy();
  expect(waiting()).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(takeCapturedInvite()).toBeNull();
});

it("leaves the next session alone when the earlier ask fails late", async () => {
  let fail: () => void = () => {};
  const dials = vi.fn(
    () =>
      new Promise<never>((_, reject) => {
        fail = () => reject(new Error("no dial"));
      }),
  );
  liveUiSeams.joinTrust = async () => ({
    blocked: "",
    peerTrustSignal: null,
    unverifiedManual: true,
  });
  liveUiSeams.transport = (routing) => ({
    ...original.transport(routing),
    dial: dials,
  });
  const ask = async (name: string) => {
    fireEvent.change(screen.getByLabelText("Your name"), {
      target: { value: name },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Ask to join/ }));
    const before = dials.mock.calls.length;
    await waitFor(() => expect(dials.mock.calls.length).toBe(before + 1));
  };
  holdLiveLink(link);
  show();
  await ask("Casey");
  const failFirst = fail;
  act(() => forgetWaitingInvite());
  expect(currentGuest()).toBeNull();
  cleanup();
  holdLiveLink(link);
  show();
  await ask("Robin");
  const next = currentGuest();
  expect(next).not.toBeNull();
  await act(async () => failFirst());
  expect(currentGuest()).toBe(next);
  expect(joinDraft.failed).toBe("");
});
