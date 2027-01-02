// @vitest-environment jsdom
import { once } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POPUP_MESSAGE, type PopupStatus } from "../popup-api.js";
import { renderPanel } from "./panel.js";

const pending = [{ host: "api.plivo.com", providers: ["plivo"] }];
const status = (updates: Partial<PopupStatus>): PopupStatus => ({
  origin: "https://opensesame-labs.github.io",
  enabled: true,
  pending: [],
  granted: [],
  ...updates,
});

function draw(updates: Partial<PopupStatus> = {}) {
  const run = { toggleSite: vi.fn(), allow: vi.fn(), revoke: vi.fn() };
  const root = document.createElement("div");
  renderPanel(root, status(updates), run);
  for (const button of root.querySelectorAll("button")) {
    expect(button.title).toBeTruthy();
    expect(button.getAttribute("aria-label")).toBe(button.title);
    expect(button.textContent).toBe("");
    expect(button.querySelector('svg[aria-hidden="true"] path')).toBeTruthy();
  }
  return { root, run };
}

describe("the popup panel", () => {
  it("offers the site switch only where there is an origin, and says what it does", () => {
    const off = draw({ origin: null, enabled: false });
    expect(off.root.querySelector("[role=switch]")).toBeNull();
    expect(off.root.textContent).toContain(
      "Open the OpenSesame app in this tab",
    );

    const on = draw();
    const toggle = on.root.querySelector("[role=switch]");
    expect(toggle?.getAttribute("aria-checked")).toBe("true");
    expect(toggle?.getAttribute("aria-label")).toBe(
      "Turn the bridge off for this site",
    );
    toggle?.dispatchEvent(new Event("click"));
    expect(on.run.toggleSite).toHaveBeenCalledOnce();
  });

  it("lists what waits with a labelled key to allow it, and runs nothing on load", () => {
    const { root, run } = draw({ pending });
    expect(run.allow).not.toHaveBeenCalled();
    const key = root.querySelector("button[aria-label='Allow api.plivo.com']");
    expect(key?.getAttribute("title")).toBe("Allow api.plivo.com");
    expect(root.textContent).toContain("plivo");
    key?.dispatchEvent(new Event("click"));
    expect(run.allow).toHaveBeenCalledWith("api.plivo.com");
  });

  it("lists what is allowed with a key to stop allowing it", () => {
    const { root, run } = draw({
      granted: [{ host: "api.plivo.com", providers: ["plivo", "other"] }],
    });
    root
      .querySelector("button[aria-label='Stop allowing api.plivo.com']")
      ?.dispatchEvent(new Event("click"));
    expect(run.revoke).toHaveBeenCalledWith("api.plivo.com");
    expect(root.textContent).toContain("plivo, other");
  });

  it("says plainly when nothing waits and nothing is allowed", () => {
    const { root } = draw({ enabled: false });
    expect(root.textContent).toContain("Nothing is waiting.");
    expect(root.textContent).toContain("No sites allowed yet.");
  });

  it("draws every host name as text, never as markup", () => {
    const { root } = draw({
      pending: [
        { host: "<img src=x onerror=alert(1)>", providers: ["<b>x</b>"] },
      ],
    });
    expect(root.querySelector("img")).toBeNull();
    expect(root.querySelector("b")).toBeNull();
  });
});

const origin = "https://example.org";
const current = status({ origin, enabled: false, pending });
const worker = () => vi.fn().mockResolvedValue({ status: current });

async function openPopup(sendMessage = worker()) {
  vi.resetModules();
  document.body.innerHTML = '<p id="notice"></p><div id="panel"></div>';
  const request = vi.fn().mockResolvedValue(false);
  vi.stubGlobal("browser", {
    runtime: { sendMessage },
    permissions: { request },
    tabs: { query: async () => [{ url: origin }] },
  });
  const focused = once(document, "focusin");
  await import("../../entrypoints/popup/main");
  await focused;
  return { request, sendMessage };
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

async function change(button: HTMLButtonElement | null) {
  const panel = button?.closest("#panel");
  if (!panel || !button) throw new Error("Missing popup control");
  button.click();
  expect(panel.getAttribute("aria-busy")).toBe("true");
  await new Promise<void>((resolve) => {
    const observer = new MutationObserver(() => {
      if (panel.hasAttribute("aria-busy")) return;
      observer.disconnect();
      resolve();
    });
    observer.observe(panel, { attributeFilter: ["aria-busy"] });
  });
}

it("keeps both site and provider grants unchanged when permission is declined", async () => {
  const { request, sendMessage } = await openPopup();
  for (const button of document.querySelectorAll("button")) {
    await change(button);
    expect(document.body.textContent).toContain("Permission declined");
  }
  expect(request).toHaveBeenCalledTimes(2);
  expect(sendMessage).toHaveBeenCalledOnce();
});

it("can retry after the worker fails to answer without reloading the popup", async () => {
  await openPopup(
    worker().mockRejectedValueOnce(new Error("worker unavailable")),
  );
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Retry");
  const retry = document.querySelector("button");
  expect(retry?.title).toBe("Retry");
  expect(retry?.textContent).toBe("");
  expect(
    retry?.querySelector('svg[aria-hidden="true"] path')?.getAttribute("d"),
  ).toContain("a9 9");
  const focused = once(document, "focusin");
  retry?.click();
  expect(retry?.disabled).toBe(true);
  await focused;
  expect(document.activeElement?.getAttribute("role")).toBe("switch");
  expect(document.getElementById("notice")?.textContent).toBe("");
});

it("refreshes the site switch after a partial failure without repeating the change", async () => {
  const { sendMessage } = await openPopup(
    worker()
      .mockResolvedValueOnce({ status: { ...current, enabled: true } })
      .mockResolvedValueOnce({ error: "bad_message" }),
  );
  const toggle = () =>
    document.querySelector<HTMLButtonElement>('[role="switch"]');
  expect(toggle()?.getAttribute("aria-checked")).toBe("true");
  await change(toggle());
  expect(toggle()?.getAttribute("aria-checked")).toBe("false");
  expect(document.getElementById("notice")?.textContent).toContain(
    "Check site permissions",
  );
  expect(sendMessage.mock.calls.map(([message]) => message)).toEqual(
    ["status", "disable", "status"].map((action) => ({
      type: POPUP_MESSAGE,
      origin,
      action,
    })),
  );
});
