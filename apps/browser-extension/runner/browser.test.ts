import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { browserGrants, browserPages, closeRunTab } from "./browser";
import { runStep } from "./driver";
import { RunnerSettings } from "./settings";
import { SealedKv } from "./store";
import { loaded } from "./tab";
import { grantCleanup } from "./temporary-grant";
import { FakeBrowser } from "./test-support/fake-browser";
import { MemoryStore, useTestDeviceKey } from "./test-support/memory";
import { RP, Site } from "./test-support/site";
import { RunnerVault } from "./vault";

let fake: FakeBrowser;
let settings: RunnerSettings;

beforeEach(() => {
  useTestDeviceKey();
  fake = new FakeBrowser(new Site("pw"));
  fake.install();
  settings = new RunnerSettings(new SealedKv(new MemoryStore()));
});
afterEach(() => vi.unstubAllGlobals());

const run = { id: "run:1", origin: RP };
const passwordUrl = `${RP}/account/password`;

function tabId() {
  const [id] = fake.tabs.keys();
  if (id === undefined) throw new Error("no tab");
  return id;
}

async function pages() {
  fake.granted.permissions.add("scripting");
  fake.granted.origins.add(`${RP}/*`);
  const opened = await browserPages(settings)(run);
  if (!opened) throw new Error("no pages");
  return opened;
}

async function passwordPage() {
  const p = await pages();
  expect(await p.navigate(passwordUrl)).toBe("ok");
  return p;
}

describe("temporary permissions", () => {
  async function granted() {
    const release = await grantCleanup(RP, settings);
    fake.granted.origins.add(`${RP}/*`);
    fake.granted.permissions.add("scripting");
    return release;
  }

  it("releases new access after a stopped request", async () => {
    await (await granted())();
    expect(fake.granted.origins.size).toBe(0);
    expect(fake.granted.permissions.has("scripting")).toBe(false);
  });

  it("preserves existing access and grants still needed elsewhere", async () => {
    fake.granted.permissions.add("scripting");
    await (await granted())();
    expect(fake.granted.permissions.has("scripting")).toBe(true);
    fake.granted.origins.add(`${RP}/*`);
    await (await granted())();
    expect(await browserGrants().has(RP)).toBe(true);
  });

  it("leaves scripting available to another site granted meanwhile", async () => {
    const release = await granted();
    fake.granted.origins.add("https://two.example/*");
    await release();
    expect(await browserGrants().has(RP)).toBe(false);
    expect(await browserGrants().has("https://two.example")).toBe(true);
  });

  it.each(["armed", "active"])(
    "keeps scripting for %s loopback work",
    async (state) => {
      const release = await granted();
      const origin = "http://localhost:8080";
      fake.granted.origins.add("http://localhost/*");
      if (state === "armed") await settings.arm(origin);
      else await settings.markActive("other", { origin, tabId: 2 });
      await release();
      expect(await browserGrants().has(RP)).toBe(false);
      expect(await browserGrants().has(origin)).toBe(true);
    },
  );

  it("preserves access for an active run", async () => {
    const release = await granted();
    await settings.markActive("run", { origin: RP, tabId: 1 });
    await release();
    expect(await browserGrants().has(RP)).toBe(true);
  });

  it("keeps a site armed while the request was pending", async () => {
    const release = await granted();
    await settings.arm(RP);
    await release();
    expect(await browserGrants().has(RP)).toBe(true);
  });
});

describe("grants", () => {
  it("holds a grant only with both the origin and the scripting permission", async () => {
    const grants = browserGrants();
    expect(await grants.has(RP)).toBe(false);
    fake.granted.origins.add(`${RP}/*`);
    expect(await grants.has(RP)).toBe(false);
    fake.granted.permissions.add("scripting");
    expect(await grants.has(RP)).toBe(true);
    expect(await grants.has("https://other.example")).toBe(false);
  });

  it("gives an origin back, and scripting with the last one", async () => {
    const grants = browserGrants();
    fake.granted.permissions.add("scripting");
    fake.granted.origins.add(`${RP}/*`);
    fake.granted.origins.add("https://two.example/*");
    await grants.revoke(RP);
    expect(fake.granted.origins.has(`${RP}/*`)).toBe(false);
    expect(fake.granted.permissions.has("scripting")).toBe(true);
    await grants.revoke("https://two.example");
    expect(fake.granted.permissions.has("scripting")).toBe(false);
  });

  it("cannot take back what the manifest declares, and does not mind", async () => {
    await expect(
      browserGrants().revoke("http://127.0.0.1"),
    ).resolves.toBeUndefined();
  });

  it("asks the browser whether a private window is allowed", async () => {
    expect(await browserGrants().privateAllowed()).toBe(true);
    fake.incognitoAllowed = false;
    expect(await browserGrants().privateAllowed()).toBe(false);
  });
});

describe("the run's page", () => {
  it("opens one background tab, remembers it, and finds it again after a restart", async () => {
    await pages();
    expect(fake.tabs.size).toBe(1);
    expect([...fake.tabs.values()][0]?.incognito).toBe(false);
    const held = (await settings.active()).get(run.id);
    expect(held?.tabId).toBe([...fake.tabs.keys()][0]);
    await browserPages(settings)(run);
    expect(fake.tabs.size).toBe(1);
  });

  it("opens a new tab when the remembered one is gone", async () => {
    await pages();
    fake.tabs.clear();
    await browserPages(settings)(run);
    expect(fake.tabs.size).toBe(1);
  });

  it("navigates, fills, checks and submits through injected page functions", async () => {
    const p = await passwordPage();
    expect(await p.waitFor("#new")).toBe("ok");
    expect(await p.fill("#new", "abc")).toBe("ok");
    expect(await p.presence("#new", "abc")).toBe("present");
    expect(await p.submit("#go")).toBe("ok");
    expect(await p.readDom([])).toContain("<form");
    expect(fake.injected).toEqual([
      "pfWaitFor",
      "pfFill",
      "pfPresence",
      "pfSubmit",
      "pfReadDom",
    ]);
  });

  it.each(["lost", "refused"])(
    "never repeats a change click when the response is %s",
    async (mode) => {
      const p = await passwordPage();
      type Answer = number | boolean | "stop";
      const result = (value: Answer) => [
        { frameId: 0, documentId: "fixture", result: value },
      ];
      type Details = { args: readonly (string | number | object)[] };
      const execute =
        vi.fn<(input: Details) => Promise<ReturnType<typeof result>>>();
      vi.stubGlobal("browser", {
        ...browser,
        scripting: { executeScript: execute },
      });
      execute
        .mockResolvedValueOnce(result(true))
        .mockResolvedValueOnce(result(123));
      if (mode === "lost") {
        execute.mockRejectedValueOnce(new Error("document replaced"));
        execute.mockResolvedValueOnce(result(true));
      } else execute.mockResolvedValueOnce(result("stop"));
      const outcome = await p.standard?.(passwordUrl, "change", {
        type: "click",
        expected: [],
        index: 0,
        candidate: "demo",
      });
      expect(outcome).toBe(mode === "lost" ? "ok" : "stop");
      expect(execute).toHaveBeenCalledTimes(mode === "lost" ? 4 : 3);
      if (mode === "lost")
        expect(execute.mock.calls[3]?.[0].args).toEqual([RP, 123]);
    },
  );

  it("distinguishes a disabled control from an enabled one in the actual tab adapter", async () => {
    const p = await passwordPage();
    const tab = [...fake.tabs.values()][0];
    const field = tab?.dom.window.document.querySelector("#new");
    if (!field) throw new Error("missing fixture field");
    field.setAttribute("disabled", "");
    expect(await p.waitFor("#new", 0)).toBe("ok");
    expect(await p.waitFor("#new", 0, true)).toBe("timeout");
    field.removeAttribute("disabled");
    expect(await p.waitFor("#new", 0, true)).toBe("ok");
  });

  it("answers navigation when the tab ends up anywhere but the run's origin", async () => {
    const p = await pages();
    expect(await p.navigate("https://evil.example/")).toBe("navigation");
  });

  it("will not inject into a tab that has left the origin", async () => {
    const p = await passwordPage();
    fake.navigateTab(tabId(), "https://evil.example/");
    const before = fake.injected.length;
    await expect(p.fill("#new", "x")).rejects.toThrow("off_origin");
    expect(fake.injected).toHaveLength(before);
  });

  async function changingOrigin() {
    const p = await passwordPage();
    const id = tabId();
    // Another armed run, or a manifest host, can make the new origin
    // accessible to scripting even though it is not this run's origin.
    fake.granted.origins.add("https://other.example/*");
    fake.beforeNextInjection = () =>
      fake.navigateTab(id, "https://other.example/account/password");
    return { p, id };
  }

  it("refuses a cross-origin navigation between the tab check and credential injection", async () => {
    const { p, id } = await changingOrigin();
    await expect(p.fill("#new", "credential-canary")).resolves.toBe(
      "off_origin",
    );
    const tab = fake.tabs.get(id);
    expect(tab?.url).toBe("https://other.example/account/password");
    expect(
      tab?.dom.window.document.querySelector<HTMLInputElement>("#new")?.value,
    ).toBe("");
  });

  it("also refuses an origin race before comparing a credential", async () => {
    const { p } = await changingOrigin();
    await expect(p.presence("#new", "credential-canary")).rejects.toThrow(
      "off_origin",
    );
  });

  it.each(["submit", "readDom", "layout", "waitFor"] as const)(
    "refuses an origin race before %s",
    async (operation) => {
      const { p } = await changingOrigin();
      const clicked = vi.fn();
      fake.onClick = clicked;
      const actions = {
        submit: () => p.submit("#go"),
        readDom: () => p.readDom([]),
        layout: () => p.layout(),
        waitFor: () => p.waitFor("#new"),
      };
      await expect(actions[operation]()).rejects.toThrow("off_origin");
      expect(clicked).not.toHaveBeenCalled();
    },
  );

  it("waits out a navigation and looks again, for a step that can be repeated", async () => {
    const p = await passwordPage();
    fake.failNextInjection = new Error("Frame with ID 0 was removed");
    fake.navigateTab(tabId(), passwordUrl);
    expect(await p.fill("#new", "abc")).toBe("ok");
    expect(fake.injected.at(-1)).toBe("pfFill");
  });

  it("never retries a submit, and reads a torn-down frame after navigation as the click it was", async () => {
    const p = await passwordPage();
    const id = tabId();
    fake.failNextInjection = new Error("Frame with ID 0 was removed");
    // The click navigated the tab before it could answer.
    const submitting = p.submit("#go");
    fake.navigateTab(id, `${RP}/account/password/done`);
    expect(await submitting).toBe("ok");
    // Exactly one attempt: a second click would be a second submit.
    expect(fake.injected).toEqual(["pfSubmit"]);
  });

  it("a submit that failed without navigating is an error, not a pass", async () => {
    const p = await passwordPage();
    fake.failNextInjection = new Error("boom");
    await expect(p.submit("#go")).rejects.toThrow("boom");
  });

  it("refuses screenshots without capturing another tab or touching masks", async () => {
    const p = await passwordPage();
    const update = vi.spyOn(browser.tabs, "update");
    expect(await p.capture(["#new", "#current"])).toBe("unsupported");
    expect(fake.captures).toEqual([]);
    expect(fake.injected).not.toContain("pfMask");
    expect(update).not.toHaveBeenCalled();
  });

  it("settles an unsupported browser screenshot as refused, never as a frame", async () => {
    const p = await pages();
    const vault = new RunnerVault(new SealedKv(new MemoryStore()));
    const result = await runStep(
      { step: "screenshot_redacted", epoch: 0, mask_selectors: ["#new"] },
      {
        run,
        pages: p,
        vault,
        backup: null,
        epoch: { epoch: 0, layout: null },
      },
    );
    expect(result).toEqual({ outcome: "failed", error: "refused" });
    expect(fake.captures).toEqual([]);
    expect(fake.injected).toEqual([]);
  });

  it("opens a private window for a fresh login, drives it, and closes it", async () => {
    const p = await pages();
    const before = fake.tabs.size;
    const clean = await p.fresh(`${RP}/login`);
    expect(clean).not.toBeNull();
    expect([...fake.tabs.values()].filter((t) => t.incognito)).toHaveLength(1);
    expect(await p.fresh(`${RP}/login`)).toBeNull();
    expect(await clean?.navigate(`${RP}/login`)).toBe("ok");
    expect(await clean?.waitFor("#pass")).toBe("ok");
    await clean?.close();
    expect(fake.tabs.size).toBe(before);
  });

  it("returns no fresh page when the browser creates no private window", async () => {
    const p = await pages();
    vi.spyOn(browser.windows, "create").mockResolvedValueOnce(undefined);
    await expect(p.fresh(`${RP}/login`)).resolves.toBeNull();
    expect([...fake.tabs.values()].some((tab) => tab.incognito)).toBe(false);
  });

  it("opens none when private windows are not allowed", async () => {
    const p = await pages();
    fake.incognitoAllowed = false;
    expect(await p.fresh(`${RP}/login`)).toBeNull();
    expect([...fake.tabs.values()].some((t) => t.incognito)).toBe(false);
  });

  it("closes the run's tab, and a tab already gone is already closed", async () => {
    await pages();
    const held = (await settings.active()).get(run.id)?.tabId ?? null;
    await closeRunTab(held);
    expect(fake.tabs.size).toBe(0);
    await expect(closeRunTab(held)).resolves.toBeUndefined();
    await expect(closeRunTab(null)).resolves.toBeUndefined();
  });
});

it("refuses a control whose label changed during review", async () => {
  const p = await passwordPage();
  expect((await p.control?.("#go"))?.label).toBe("Change");
  expect(await p.submit("#go", "Save password")).toBe("invalid");
});

it("observes completion even if tabs.get resolves with a stale loading snapshot", async () => {
  await browser.tabs.create({});
  const current = tabId();
  const tab = {
    ...(await browser.tabs.get(current)),
    status: "loading" as const,
  };
  const events = browser.tabs.onUpdated;
  const subscribe = vi.spyOn(events, "addListener");
  const unsubscribe = vi.spyOn(events, "removeListener");
  vi.spyOn(browser.tabs, "get").mockImplementationOnce(async (id) => {
    const listener = subscribe.mock.calls[0]?.[0];
    if (!listener) throw new Error("no load listener");
    listener(id, { status: "complete" }, tab);
    return tab;
  });
  expect(await loaded(current, 500)).toBe(true);
  expect(unsubscribe).toHaveBeenCalledWith(subscribe.mock.calls[0]?.[0]);
});
