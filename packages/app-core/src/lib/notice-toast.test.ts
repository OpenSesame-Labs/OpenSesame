import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  type ToastMessage,
  arrivalSurface,
  desktopRinging,
  setDesktopRinging,
  showToast,
  subscribeToasts,
  toastOf,
} from "./notice-toast.js";
import {
  type Notice,
  clearNotices,
  dismissNotice,
  listNotices,
  pushNotice,
  subscribeNotices,
} from "./notices.js";

afterEach(() => {
  setDesktopRinging(false);
  clearNotices();
});

describe("arrivalSurface: one surface per arrival", () => {
  it("toasts in front of the person, whatever the desktop setting", () => {
    expect(arrivalSurface({ away: false, desktop: false })).toBe("toast");
    expect(arrivalSurface({ away: false, desktop: true })).toBe("toast");
  });

  it("rings the desktop, and no toast, when away with desktop on", () => {
    expect(arrivalSurface({ away: true, desktop: true })).toBe("desktop");
  });

  it("leaves a notice to the tray alone when away with desktop off", () => {
    expect(arrivalSurface({ away: true, desktop: false })).toBeNull();
  });
});

describe("toastOf", () => {
  it("carries the notice's words, tone and route, and defaults the tone to info", () => {
    const words = {
      id: "n1",
      title: "Host unreachable",
      body: "Retry when it is back.",
      open: { to: "/connections", label: "Open connections" },
    };
    const notice: Notice = {
      ...words,
      kind: "status",
      createdAt: new Date(0).toISOString(),
    };
    expect(toastOf(notice)).toEqual({ ...words, tone: "info" });
    expect(toastOf({ ...notice, tone: "err" }).tone).toBe("err");
  });

  it("carries a worded recommendation's compact preview without replacing its full words", () => {
    const run = vi.fn();
    const act = { label: "Set up backups", worded: true, run };
    const notice: Notice = {
      id: "recommend.backups",
      kind: "status",
      title: "Back this vault up automatically",
      body: "A connected forge keeps an encrypted copy current.",
      createdAt: new Date(0).toISOString(),
    };
    const words = { title: notice.title, body: notice.body };
    expect(
      toastOf({ ...notice, act: { ...act, compactTitle: "Back up vault" } }),
    ).toMatchObject({
      ...words,
      compactTitle: "Back up vault",
      choice: { label: "Set up backups", run },
    });
    for (const fallback of [act, { ...act, compactTitle: "  " }]) {
      const toast = toastOf({ ...notice, act: fallback });
      expect(toast).toMatchObject(words);
      expect(toast.compactTitle).toBeUndefined();
    }
  });
});

describe("the toast bus", () => {
  it("delivers a shown toast to every listener until it unsubscribes", () => {
    const first = vi.fn<(toast: ToastMessage) => void>();
    const second = vi.fn<(toast: ToastMessage) => void>();
    const offFirst = subscribeToasts(first);
    onTestFinished(offFirst);
    onTestFinished(subscribeToasts(second));
    const toast: ToastMessage = {
      id: "t",
      tone: "warn",
      title: "Waiting",
      body: "One.",
    };
    showToast(toast);
    expect(first).toHaveBeenCalledWith(toast);
    expect(second).toHaveBeenCalledWith(toast);
    offFirst();
    showToast(toast);
    expect(first).toHaveBeenCalledOnce();
    expect(second).toHaveBeenCalledTimes(2);
  });

  it("drops a toast nobody is listening for without failing", () => {
    const toast: ToastMessage = {
      id: "x",
      tone: "info",
      title: "t",
      body: "b",
    };
    expect(() => showToast(toast)).not.toThrow();
  });
});

describe("the desktop flag", () => {
  it("is off until a capability that owns desktop rings says otherwise", () => {
    expect(desktopRinging()).toBe(false);
    setDesktopRinging(true);
    expect(desktopRinging()).toBe(true);
    setDesktopRinging(false);
    expect(desktopRinging()).toBe(false);
  });
});

describe("notices", () => {
  it("keeps a single guest-claim notice and can dismiss it", () => {
    const title = "Claim this guest session";
    const claim = (body: string, userCode: string) =>
      pushNotice({ kind: "guest_claim", title, body, userCode });
    claim("first", "AAAA-BBBB");
    claim("second", "CCCC-DDDD");
    const notices = listNotices();
    expect(notices).toHaveLength(1);
    expect(notices[0]?.body).toBe("second");
    expect(notices[0]?.userCode).toBe("CCCC-DDDD");
    dismissNotice(notices[0]?.id ?? "");
    expect(listNotices()).toHaveLength(0);
  });

  it("notifies subscribers only for real changes and stops after unsubscribe", () => {
    let calls = 0;
    const unsubscribe = subscribeNotices(() => {
      calls += 1;
    });
    onTestFinished(unsubscribe);
    expect(() => dismissNotice("missing")).not.toThrow();
    expect(calls).toBe(0);
    const notice = pushNotice({
      id: "notice-one",
      kind: "guest_claim",
      title: "Claim",
      body: "Body",
    });
    expect(calls).toBe(1);
    dismissNotice("missing");
    expect(calls).toBe(1);
    dismissNotice(notice.id);
    expect(calls).toBe(2);
    clearNotices();
    expect(calls).toBe(2);
    pushNotice({ kind: "guest_claim", title: "Again", body: "Again" });
    expect(calls).toBe(3);
    clearNotices();
    expect(calls).toBe(4);
    unsubscribe();
    pushNotice({ kind: "guest_claim", title: "Silent", body: "Silent" });
    expect(calls).toBe(4);
  });
});
