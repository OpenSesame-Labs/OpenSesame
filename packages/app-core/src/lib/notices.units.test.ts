/** @vitest-environment jsdom */
/**
 * Atomic unit tests for the notice store.
 *
 * `notices.ts` is in the Stryker `mutate` set at a 100% break threshold, so
 * every branch, every `emit()` and every filter predicate here is pinned by an
 * assertion that fails if the behavior changes. Notices drive the "you still
 * need to attach your sign-in" prompt (ADR 0033 §4), so a silently dropped
 * emit or a broken dedupe is a user-visible loss, not cosmetic.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { subscribeToastHides } from "./notice-toast.js";
import {
  type Notice,
  type StatusNoticeInput,
  appendStatusNotice,
  clearNotices,
  dismissNotice,
  listNotices,
  pushNotice,
  removeStatusNotice,
  restorePersistedTrayNotices,
  setStatusNotice,
  subscribeNoticeArrivals,
  subscribeNotices,
} from "./notices.js";
import { storedQueuedGoalIds, tutorialQueueSeams } from "./tutorial-queue.js";

afterEach(() => {
  clearNotices();
});

function push(
  kind: "guest_claim" | "federated_link",
  title = "t",
  id?: string,
) {
  return pushNotice({
    kind,
    title,
    body: "b",
    ...(id !== undefined ? { id } : undefined),
  });
}

describe("pushNotice", () => {
  it("returns the stored notice, with a generated id and timestamp", () => {
    const notice = push("guest_claim");
    expect(notice.id).toBeTruthy();
    expect(notice.createdAt).toBeTruthy();
    expect(Number.isNaN(Date.parse(notice.createdAt))).toBe(false);
    expect(listNotices()).toEqual([notice]);
  });

  it("honors an explicit id instead of generating one", () => {
    expect(push("guest_claim", "t", "fixed-id").id).toBe("fixed-id");
  });

  it("replaces any existing notice of the same kind", () => {
    push("guest_claim", "first");
    const second = push("guest_claim", "second");
    expect(listNotices()).toEqual([second]);
    expect(listNotices()).toHaveLength(1);
  });

  it("keeps notices of a different kind", () => {
    const guest = push("guest_claim");
    const federated = push("federated_link");
    // Order matters: the survivor stays first, the new one is appended.
    expect(listNotices()).toEqual([guest, federated]);
  });

  it("notifies subscribers", () => {
    const listener = vi.fn();
    subscribeNotices(listener);
    push("guest_claim");
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

function statusInput(over: Partial<StatusNoticeInput> = {}): StatusNoticeInput {
  return {
    id: "host-down",
    tone: "warn",
    title: "Service unavailable",
    body: "b",
    ...over,
  };
}

describe("appendStatusNotice", () => {
  it("appends without replacing prior status rows and notifies arrivals", () => {
    const arrival = vi.fn();
    subscribeNoticeArrivals(arrival);
    appendStatusNotice(statusInput({ body: "first" }));
    appendStatusNotice(statusInput({ body: "second" }));
    expect(listNotices()).toHaveLength(2);
    expect(arrival).toHaveBeenCalledTimes(2);
  });
});

describe("setStatusNotice", () => {
  it("replaces a prior row with the same id instead of stacking", () => {
    const id = "vault:kept-draft:test-item";
    setStatusNotice(statusInput({ id, title: "Unsaved item kept", body: "a" }));
    setStatusNotice(statusInput({ id, title: "Unsaved item kept", body: "a" }));
    expect(listNotices().filter((notice) => notice.id === id)).toHaveLength(1);
  });

  it("stores a status notice keyed by id and emits", () => {
    const listener = vi.fn();
    subscribeNotices(listener);
    const notice = setStatusNotice(statusInput());
    expect(notice.kind).toBe("status");
    expect(notice.createdAt).toBeTruthy();
    expect(listNotices()).toEqual([notice]);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("does not announce a standing status update as an arrival", () => {
    const arrival = vi.fn();
    subscribeNoticeArrivals(arrival);
    setStatusNotice(statusInput());
    expect(arrival).not.toHaveBeenCalled();
  });

  it("does not collapse status notices with claim notices or each other", () => {
    const claim = pushNotice({ kind: "guest_claim", title: "t", body: "b" });
    const first = setStatusNotice(statusInput());
    const second = setStatusNotice(statusInput({ id: "identity-session" }));
    expect(listNotices()).toEqual([claim, first, second]);
  });

  it("replaces the notice with the same id when the words change", () => {
    const first = setStatusNotice(statusInput({ body: "first" }));
    const listener = vi.fn();
    subscribeNotices(listener);
    const second = setStatusNotice(statusInput({ body: "second" }));
    expect(listNotices()).toEqual([second]);
    expect(second.createdAt).toBe(first.createdAt);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("compares every wording field when deciding to replace", () => {
    for (const over of [
      { tone: "err" as const },
      { title: "t2" },
      { body: "b2" },
      { ceremony: "identity" as const },
      { ceremonyLabel: "Open" },
      { retryLabel: "Again" },
      { transient: true },
      { act: { label: "Turn on", run: vi.fn() } },
      { alt: { label: "Later", run: vi.fn() } },
      { open: { to: "/unlock", label: "Unlock" } },
    ]) {
      clearNotices();
      setStatusNotice(statusInput());
      const listener = vi.fn();
      const unsubscribe = subscribeNotices(listener);
      setStatusNotice(statusInput(over));
      expect(listener).toHaveBeenCalledTimes(1);
      unsubscribe();
    }
  });

  it("replaces a route when only its path or only its label changes", () => {
    const open = { to: "/unlock", label: "Unlock" };
    for (const next of [
      { ...open, to: "/settings" },
      { ...open, label: "Open the vault" },
    ]) {
      setStatusNotice(statusInput({ open }));
      setStatusNotice(statusInput({ open: next }));
      expect(listNotices()[0]?.open).toEqual(next);
    }
  });

  it("keeps two conditions that happen to use the same words", () => {
    setStatusNotice(statusInput());
    setStatusNotice(statusInput({ id: "identity-down" }));
    expect(listNotices().map((notice) => notice.id)).toEqual([
      "host-down",
      "identity-down",
    ]);
  });

  it("swaps only the retry closure in place, without an emit", () => {
    setStatusNotice(statusInput());
    const listener = vi.fn();
    subscribeNotices(listener);
    const retry = vi.fn();
    const kept = setStatusNotice(statusInput({ retry }));
    expect(listener).not.toHaveBeenCalled();
    expect(listNotices()).toEqual([kept]);
    kept.retry?.();
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("swaps only the act closure in place, without an emit", () => {
    const run0 = vi.fn();
    setStatusNotice(statusInput({ act: { label: "Turn off", run: run0 } }));
    const listener = vi.fn();
    subscribeNotices(listener);
    const run = vi.fn();
    const kept = setStatusNotice(
      statusInput({ act: { label: "Turn off", run } }),
    );
    expect(listener).not.toHaveBeenCalled();
    expect(listNotices()).toEqual([kept]);
    kept.act?.run();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("is dismissible like any other notice", () => {
    const notice = setStatusNotice(statusInput());
    dismissNotice(notice.id);
    expect(listNotices()).toEqual([]);
  });
});

describe("subscribeNotices", () => {
  it("stops notifying after the returned unsubscribe runs", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeNotices(listener);
    push("guest_claim");
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    push("federated_link");
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("notifies every registered subscriber", () => {
    const a = vi.fn();
    const b = vi.fn();
    const offA = subscribeNotices(a);
    const offB = subscribeNotices(b);
    push("guest_claim");
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    offA();
    offB();
  });
});

describe("dismissNotice", () => {
  it("removes only the named notice and emits", () => {
    const guest = push("guest_claim");
    const federated = push("federated_link");
    const listener = vi.fn();
    subscribeNotices(listener);

    dismissNotice(guest.id);
    expect(listNotices()).toEqual([federated]);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("does not emit when the id matches nothing", () => {
    push("guest_claim");
    const listener = vi.fn();
    subscribeNotices(listener);

    dismissNotice("no-such-id");
    expect(listNotices()).toHaveLength(1);
    expect(listener).not.toHaveBeenCalled();
  });
});

describe("clearNotices", () => {
  it("empties the list and emits", () => {
    push("guest_claim");
    const listener = vi.fn();
    subscribeNotices(listener);

    clearNotices();
    expect(listNotices()).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("does not emit when already empty", () => {
    const listener = vi.fn();
    subscribeNotices(listener);

    clearNotices();
    expect(listener).not.toHaveBeenCalled();
  });
});

describe("subscribeNoticeArrivals", () => {
  it("stops announcing after the returned unsubscribe runs", () => {
    const arrival = vi.fn();
    subscribeNoticeArrivals(arrival)();
    push("guest_claim");
    expect(arrival).not.toHaveBeenCalled();
  });
});

describe("restorePersistedTrayNotices", () => {
  const stored = (id: string, createdAt: string): Notice => ({
    ...statusInput({ id, body: "stored" }),
    kind: "status",
    createdAt,
  });

  it("lays history around what is showing, oldest first, and emits", () => {
    const live = setStatusNotice(statusInput({ id: "live", body: "now" }));
    const claim = push("guest_claim", "t", "claim");
    const listener = vi.fn();
    const unsubscribe = subscribeNotices(listener);
    const later = stored("later", "2999-01-01T00:00:00.000Z");
    const earlier = stored("earlier", "2001-01-01T00:00:00.000Z");
    restorePersistedTrayNotices([
      later,
      earlier,
      stored("live", "2000-01-01T00:00:00.000Z"),
      stored("claim", "2000-01-01T00:00:00.000Z"),
    ]);
    expect(listNotices()).toHaveLength(4);
    expect(listNotices()[0]).toBe(earlier);
    expect(listNotices().slice(1, 3)).toEqual(
      expect.arrayContaining([live, claim]),
    );
    expect(listNotices()[3]).toBe(later);
    expect(listener).toHaveBeenCalledOnce();
    unsubscribe();
  });
});

describe("a tutorial's notice", () => {
  const GOAL = "feature.passkeys";
  const real = { ...tutorialQueueSeams };
  let stored = "";
  const hidden: string[] = [];
  let release = () => {};

  beforeEach(() => {
    stored = JSON.stringify({ goals: [GOAL] });
    hidden.length = 0;
    release = subscribeToastHides((id) => hidden.push(id));
    tutorialQueueSeams.read = () => stored;
    tutorialQueueSeams.write = (raw) => {
      stored = raw;
    };
  });
  afterEach(() => {
    release();
    Object.assign(tutorialQueueSeams, real);
  });

  it.each([dismissNotice, removeStatusNotice])(
    "takes its toast with it, and no other notice does: %o",
    (remove) => {
      for (const id of [
        "tutorial.pause.session",
        "setup.minimal.confirm",
        "tutorial.queue.",
        "host-down",
        "about.tutorial.queue.",
      ])
        remove(setStatusNotice(statusInput({ id })).id);
      expect(listNotices()).toEqual([]);
      expect(hidden).toEqual([
        "tutorial.pause.session",
        "setup.minimal.confirm",
        "tutorial.queue.",
      ]);
    },
  );

  it("leaves the queue when it is dismissed, not when it is only removed", async () => {
    removeStatusNotice(`tutorial.queue.${GOAL}`);
    // As long as the queue's prefix, so a missed check would name the goal.
    dismissNotice(`service.outage.${GOAL}`);
    await vi.dynamicImportSettled();
    expect(storedQueuedGoalIds()).toEqual([GOAL]);
    dismissNotice(`tutorial.queue.${GOAL}`);
    await vi.waitFor(() => expect(storedQueuedGoalIds()).toEqual([]));
  });
});
