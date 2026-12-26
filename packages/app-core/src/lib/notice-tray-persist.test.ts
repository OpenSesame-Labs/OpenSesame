/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from "vitest";
import { configureHost } from "../host.js";
import { maybeLocalStore } from "../ports.js";
import { createTestHost } from "../test-host.js";
import { atRestReady } from "./at-rest/key.js";
import {
  installTrayNoticePersistence,
  restoreTrayNoticeHistory,
} from "./notice-tray-persist.js";
import {
  appendStatusNotice,
  clearNotices,
  dismissNotice,
  listNotices,
  setStatusNotice,
} from "./notices.js";

afterEach(() => {
  clearNotices();
  maybeLocalStore()?.removeItem("opensesame.tray-history");
});

describe("notice tray persistence", () => {
  it("does not restore a temporary screen-specific notice", async () => {
    configureHost(createTestHost());
    installTrayNoticePersistence();
    setStatusNotice({
      id: "temporary-tutorial",
      tone: "info",
      title: "Tutorial",
      body: "Start the tutorial.",
      transient: true,
    });
    await atRestReady();
    clearNotices();
    await restoreTrayNoticeHistory();
    expect(listNotices()).toHaveLength(0);
  });

  it("restores status history after reload", async () => {
    configureHost(createTestHost());
    installTrayNoticePersistence();
    appendStatusNotice({
      id: "identity.claim.test",
      tone: "err",
      title: "Claim",
      body: "That code did not match.",
      ceremony: "identity",
      ceremonyLabel: "Repair Identity",
      open: { to: "/unlock", label: "Unlock" },
    });
    await atRestReady();
    clearNotices();
    expect(listNotices()).toHaveLength(0);
    await restoreTrayNoticeHistory();
    expect(listNotices()).toMatchObject([
      {
        id: "identity.claim.test",
        tone: "err",
        body: "That code did not match.",
        ceremony: "identity",
        ceremonyLabel: "Repair Identity",
        open: { to: "/unlock", label: "Unlock" },
      },
    ]);
  });

  const row = (id: string) => ({
    id,
    tone: "info" as const,
    title: id,
    body: `${id} body.`,
  });
  /** This page goes away and another opens on the same storage. */
  const reload = async () => {
    clearNotices();
    installTrayNoticePersistence();
    await restoreTrayNoticeHistory();
    return listNotices().map(({ id }) => id);
  };

  it("keeps a row another tab raised when this tab dismisses its own", async () => {
    configureHost(createTestHost());
    await atRestReady();
    installTrayNoticePersistence();
    appendStatusNotice(row("theirs"));
    // A tab that opened before that row was raised.
    clearNotices();
    installTrayNoticePersistence();
    appendStatusNotice(row("mine"));
    dismissNotice("mine");
    expect(await reload()).toEqual(["theirs"]);
  });

  it("does not put back a row another tab dismissed", async () => {
    configureHost(createTestHost());
    await atRestReady();
    installTrayNoticePersistence();
    appendStatusNotice(row("answered"));
    // The other tab dismissed the only row, which clears the history.
    maybeLocalStore()?.removeItem("opensesame.tray-history");
    appendStatusNotice(row("later"));
    expect(listNotices()).toHaveLength(2);
    expect(await reload()).toEqual(["later"]);
  });

  it("saves a new outcome under an id another tab dismissed", async () => {
    configureHost(createTestHost());
    await atRestReady();
    installTrayNoticePersistence();
    setStatusNotice(row("reused"));
    maybeLocalStore()?.removeItem("opensesame.tray-history");
    setStatusNotice({ ...row("reused"), tone: "err", body: "It failed." });
    expect(await reload()).toEqual(["reused"]);
    expect(listNotices()[0]?.body).toBe("It failed.");
  });

  it("keeps the newer wording another tab gave a shared row", async () => {
    configureHost(createTestHost());
    await atRestReady();
    installTrayNoticePersistence();
    setStatusNotice(row("reused"));
    const stored = maybeLocalStore()?.getItem("opensesame.tray-history") ?? "";
    maybeLocalStore()?.setItem(
      "opensesame.tray-history",
      stored.replace("reused body.", "Another tab's failure."),
    );
    // Neither an unrelated save nor dismissing the old copy loses it.
    appendStatusNotice(row("later"));
    dismissNotice("reused");
    expect(await reload()).toEqual(["reused", "later"]);
    expect(listNotices()[0]?.body).toBe("Another tab's failure.");
  });
});
