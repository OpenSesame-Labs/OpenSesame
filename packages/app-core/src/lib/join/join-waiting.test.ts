/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configureHost } from "../../host.js";
import { createTestHost } from "../../test-host.js";
import { atRestReady, forgetAtRestKeyForTest } from "../at-rest/key.js";
import { heldLiveLink, liveValue } from "../live/link.js";
import { listNotices } from "../notices.js";
import {
  type CapturedInvite,
  captureInviteFromPage,
  closeInvite,
  forgetWaitingInvite,
  resetCapturedInviteForTests,
  retireInvite,
  returnCapturedInvite,
  takeCapturedInvite,
  takeCapturedLiveLink,
  takePersistedLiveLink,
} from "./invite.js";

/** Several invites can wait for one lock screen, and each has one end. */

const token = (letter: string) => `osc_dlg_offer.${letter.repeat(40)}`;
const invite = (letter: string): CapturedInvite => ({
  kind: "invite",
  invite: { token: token(letter), endpoint: null },
});
const link = {
  admission: "open" as const,
  owner: "A".repeat(87),
  secret: "A".repeat(43),
  routes: null,
};
const titles = () => listNotices().map((notice) => notice.title);
const comesBack = (each: CapturedInvite, opens = true) =>
  returnCapturedInvite(each, Promise.resolve(opens));
function paste(hash: string) {
  window.history.replaceState(null, "", `/vault${hash}`);
  return captureInviteFromPage();
}

beforeEach(() => {
  sessionStorage.clear();
  resetCapturedInviteForTests();
  forgetWaitingInvite();
});
afterEach(() => window.history.replaceState(null, "", "/"));

describe("invites waiting for the lock screen", () => {
  it("keeps every one, newest arrival first and returns behind", async () => {
    await comesBack(invite("a"));
    await comesBack(invite("b"));
    paste(`#token=${token("c")}`);
    expect(takeCapturedInvite()).toEqual(invite("c"));
    expect(titles()).toContain("An invite is waiting");
    expect(takeCapturedInvite()).toEqual(invite("a"));
    expect(takeCapturedInvite()).toEqual(invite("b"));
    expect(takeCapturedInvite()).toBeNull();
    expect(titles()).not.toContain("An invite is waiting");
  });

  it("holds one copy of an invite that comes back twice", async () => {
    await comesBack(invite("a"));
    await comesBack(invite("a"));
    takeCapturedInvite();
    expect(takeCapturedInvite()).toBeNull();
  });

  it("drops the waiting copy of an invite that was used or closed", async () => {
    await comesBack(invite("a"));
    await comesBack(invite("b"));
    retireInvite(token("a"), "accepted");
    closeInvite(invite("b"));
    expect(takeCapturedInvite()).toBeNull();
    expect(titles()).not.toContain("An invite is waiting");
  });

  it("finds a live link behind a Host invite without spending the invite", () => {
    paste(`#live=${liveValue(link)}`);
    paste(`#token=${token("a")}`);
    expect(takeCapturedLiveLink()).toEqual(link);
    expect(takeCapturedInvite()).toEqual(invite("a"));
  });

  it("forgets a closed live link everywhere, the address included", () => {
    paste(`#live=${liveValue(link)}&view=list`);
    takeCapturedLiveLink();
    expect(takePersistedLiveLink()).toEqual(link);
    closeInvite({ kind: "live", link });
    expect(takePersistedLiveLink()).toBeNull();
    expect(heldLiveLink()).toBeNull();
    expect(window.location.hash).toBe("#view=list");
    expect(captureInviteFromPage()).toBeNull();
  });
});

describe("a live link among others", () => {
  const other = { ...link, secret: `B${"A".repeat(42)}` };

  it("keeps the reload copy of the link that is open", () => {
    paste(`#live=${liveValue(link)}`);
    paste(`#live=${liveValue(other)}`);
    expect(takeCapturedInvite()).toEqual({ kind: "live", link: other });
    closeInvite({ kind: "live", link: other });
    expect(takeCapturedInvite()).toEqual({ kind: "live", link });
    expect(takePersistedLiveLink()).toEqual(link);
  });

  it("closes without taking another link out of storage or the address", () => {
    paste(`#live=${liveValue(other)}`);
    closeInvite({ kind: "live", link });
    expect(takePersistedLiveLink()).toEqual(other);
  });

  it("leaves the address, and so the history, as soon as a copy is kept", () => {
    paste(`#live=${liveValue(link)}&view=list`);
    expect(window.location.hash).toBe("#view=list");
    expect(takePersistedLiveLink()).toEqual(link);
  });

  /** This tab as a browser has it: the at-rest key loads after boot. */
  async function withKey(
    load: () => Promise<Uint8Array>,
    check: () => Promise<void>,
  ) {
    forgetAtRestKeyForTest();
    configureHost(createTestHost({ atRestKeys: { load } }));
    try {
      await check();
    } finally {
      forgetWaitingInvite();
      forgetAtRestKeyForTest();
      configureHost(createTestHost());
    }
  }

  it("waits in the address until the at-rest key can store it", async () => {
    const hash = `#live=${liveValue(link)}`;
    await withKey(
      async () => new Uint8Array(32),
      async () => {
        paste(hash);
        expect(window.location.hash).toBe(hash);
        await atRestReady();
        expect(window.location.hash).toBe("");
        expect(takePersistedLiveLink()).toEqual(link);
      },
    );
  });

  it("stays in the address when the at-rest key cannot be had", async () => {
    const hash = `#live=${liveValue(link)}`;
    await withKey(
      () => Promise.reject(new Error("no IndexedDB")),
      async () => {
        paste(hash);
        await atRestReady();
        expect(window.location.hash).toBe(hash);
      },
    );
  });

  it("stays in the address only where nothing can be stored, until sign-out", () => {
    const blocked = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("blocked");
      });
    try {
      const hash = `#live=${liveValue(other)}`;
      paste(hash);
      closeInvite({ kind: "live", link });
      expect(window.location.hash).toBe(hash);
      forgetWaitingInvite();
      expect(window.location.hash).toBe("");
      expect(captureInviteFromPage()).toBeNull();
    } finally {
      blocked.mockRestore();
    }
  });
});

describe("an invite that ended while the vault opened over it", () => {
  /** Handed back, then its last request answers. */
  async function ends(each: CapturedInvite, opens: boolean, how = () => {}) {
    const back = comesBack(each, opens);
    how();
    await back;
  }

  it.each<[string, CapturedInvite, () => void, string]>([
    ["cannot open", invite("a"), () => {}, "An invite did not open"],
    [
      "was refused as gone",
      invite("b"),
      () => retireInvite(token("b")),
      "An invite did not open",
    ],
    [
      "joined",
      invite("c"),
      () => retireInvite(token("c"), "accepted"),
      "You joined",
    ],
  ])("says so when it %s", async (_, each, how, title) => {
    await ends(each, false, how);
    expect(titles()).toEqual([title]);
    expect(takeCapturedInvite()).toBeNull();
    // Not the next person's to read.
    forgetWaitingInvite();
    expect(titles()).toEqual([]);
  });

  it("says nothing the screen already said", async () => {
    retireInvite(token("a"));
    await ends(invite("a"), false);
    await ends({ kind: "leaked" }, false);
    expect(titles()).toEqual([]);
  });

  it("stays closed when it was closed before the answer came", async () => {
    await ends(invite("a"), true, () => closeInvite(invite("a")));
    expect(takeCapturedInvite()).toBeNull();
    expect(titles()).toEqual([]);
  });

  it("says nothing after a sign-out", async () => {
    await ends(invite("a"), false, forgetWaitingInvite);
    expect(titles()).toEqual([]);
  });

  it("keeps the waiting notice out of what a reload brings back", async () => {
    await comesBack(invite("a"));
    expect(listNotices()[0]?.transient).toBe(true);
  });
});
