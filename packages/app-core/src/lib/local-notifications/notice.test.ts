import { describe, expect, it } from "vitest";
import {
  LOCAL_DESTINATIONS,
  LOCAL_DESTINATION_MODE,
  allowedDestinations as allowed,
  effectiveDestinations as effective,
  mayDecideFrom,
} from "./destinations.js";
import { NOTICE_ROUTE, noticeOf, noticeWords, parseNotice } from "./notice.js";

describe("what a notice carries", () => {
  const request = { kind: "local-access", action: "review" } as const;
  const ref = "9f1c1a3e-7d1d-4f56-9f6f-2f9e0a0d4c11";
  const notice = { ...request, ref };

  it("is the closed contract and nothing the row said besides", () => {
    const row = { ...notice, expiresAt: "2026-10-04T10:05:00.000Z" };
    expect(noticeOf(row)).toEqual(notice);
  });

  it("reads back exactly that and refuses anything else", () => {
    expect(parseNotice(notice)).toEqual(notice);
    expect(parseNotice({ ...notice, extra: "x" })).toEqual(notice);
    for (const bad of [
      null,
      "text",
      [],
      { ...notice, kind: "other" },
      { ...notice, action: "approve" },
      { ...notice, ref: "short" },
      { ...notice, ref: `${ref}/../x` },
      request,
    ])
      expect(parseNotice(bad), JSON.stringify(bad)).toBeNull();
  });

  it("drops a field a click was not meant to honor", () => {
    const extra = { decision: "approve", to: "https://elsewhere.example.test" };
    expect(parseNotice({ ...notice, ...extra })).toStrictEqual(notice);
  });
});

describe("the words", () => {
  it("say how many wait, and the same thing for every request", () => {
    expect(noticeWords(1)).toEqual({
      title: "Request waiting",
      body: "A request is waiting for you.",
    });
    expect(noticeWords(3)).toEqual({
      title: "Requests waiting",
      body: "3 requests are waiting for you.",
    });
  });

  it("lead to the list a request is decided from, not to a decision", () => {
    expect(NOTICE_ROUTE).toBe("/access?view=requests#local-requests");
  });
});

const appOnly = ["in_app"] as const;
const withTab = ["in_app", "tab_title"] as const;
const withSystem = ["in_app", "system"] as const;
const all = ["in_app", "tab_title", "system"] as const;

describe("what a place may be trusted with", () => {
  it("lets only the in-app ceremony carry a decision", () => {
    expect(LOCAL_DESTINATIONS.filter(mayDecideFrom)).toEqual(appOnly);
    expect(LOCAL_DESTINATION_MODE.tab_title).toBe("notify");
    expect(LOCAL_DESTINATION_MODE.system).toBe("notify");
  });
});

describe("what policy allows on this device", () => {
  it("always allows the in-app place and nothing else by default", () => {
    expect(allowed({ tabTitle: false, system: "default" })).toEqual(appOnly);
  });

  it("allows a system notification only once the browser permits it", () => {
    for (const system of ["default", "denied", "unsupported"] as const) {
      expect(allowed({ tabTitle: true, system }), system).toEqual(withTab);
    }
    expect(allowed({ tabTitle: true, system: "granted" })).toEqual(all);
  });

  it("allows the tab's mark only where there is a document to carry it", () => {
    expect(allowed({ tabTitle: false, system: "granted" })).toEqual(withSystem);
  });
});

describe("what a preference may do to it", () => {
  const reordered = ["system", "in_app", "tab_title"] as const;
  const duplicate = ["tab_title", "tab_title", "in_app"] as const;
  it.each([
    ["reorders what is allowed", reordered, reordered],
    ["narrows what is allowed", withTab, withTab],
    ["never yields a place twice", duplicate, ["tab_title", "in_app"]],
  ] as const)("%s", (_, preference, expected) => {
    expect(effective([...preference], all)).toEqual(expected);
  });

  it("never adds a place policy refused", () => {
    const denied = allowed({ tabTitle: true, system: "denied" });
    expect(effective(all, denied)).toEqual(withTab);
    expect(effective(all, appOnly)).toEqual(appOnly);
  });

  it("never turns the in-app place off, however the preference reads", () => {
    expect(effective(["system"], all)).toEqual(withSystem);
    expect(effective([], all)).toEqual(appOnly);
    expect(effective([], [])).toEqual(appOnly);
  });

  it("only ever yields a place of the closed set", () => {
    for (const place of effective(all, all))
      expect(LOCAL_DESTINATIONS).toContain(place);
  });

  it("never lets a result carry a decision from a place that cannot", () => {
    for (const preferred of [all, ["system"] as const, [] as const])
      for (const place of effective(preferred, all))
        expect(mayDecideFrom(place), place).toBe(place === "in_app");
  });
});
