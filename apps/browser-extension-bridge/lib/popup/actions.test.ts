// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";

const origin = "https://example.org";
const status = {
  origin,
  enabled: false,
  pending: [{ host: "api.plivo.com", providers: ["plivo"] }],
  granted: [],
};

async function setup() {
  vi.resetModules();
  document.body.innerHTML = '<p id="notice"></p><div id="panel"></div>';
  const request = vi.fn().mockResolvedValue(false);
  const sendMessage = vi.fn().mockResolvedValue({ status });
  vi.stubGlobal("browser", {
    runtime: { sendMessage },
    permissions: { request },
    tabs: { query: async () => [{ url: origin }] },
  });
  return { request, sendMessage };
}

afterEach(() => vi.unstubAllGlobals());

it("keeps both site and provider grants unchanged when permission is declined", async () => {
  const { request, sendMessage } = await setup();
  await import("../../entrypoints/popup/main");
  for (const button of document.querySelectorAll("button")) {
    button.click();
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain("Permission declined"),
    );
  }
  expect(request).toHaveBeenCalledTimes(2);
  expect(sendMessage).toHaveBeenCalledOnce();
});

it("can retry after the worker fails to answer without reloading the popup", async () => {
  const { sendMessage } = await setup();
  sendMessage.mockRejectedValueOnce(new Error("worker unavailable"));
  await import("../../entrypoints/popup/main");
  await vi.waitFor(() =>
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Retry"),
  );
  const retry = document.querySelector("button");
  expect(retry?.title).toBe("Retry");
  expect(retry?.textContent).toBe("");
  expect(
    retry?.querySelector('svg[aria-hidden="true"] path')?.getAttribute("d"),
  ).toContain("a9 9");
  retry?.click();
  await vi.waitFor(() =>
    expect(document.activeElement?.getAttribute("role")).toBe("switch"),
  );
  expect(document.getElementById("notice")?.textContent).toBe("");
});

it("refreshes the site switch after a partial failure without repeating the change", async () => {
  const { sendMessage } = await setup();
  sendMessage
    .mockResolvedValueOnce({ status: { ...status, enabled: true } })
    .mockResolvedValueOnce({ error: "bad_message" });
  await import("../../entrypoints/popup/main");
  const toggle = () =>
    document.querySelector<HTMLButtonElement>('[role="switch"]');
  await vi.waitFor(() =>
    expect(toggle()?.getAttribute("aria-checked")).toBe("true"),
  );
  toggle()?.click();
  await vi.waitFor(() =>
    expect(toggle()?.getAttribute("aria-checked")).toBe("false"),
  );
  expect(document.getElementById("notice")?.textContent).toContain(
    "Check site permissions",
  );
  expect(sendMessage.mock.calls.map(([message]) => message.action)).toEqual([
    "status",
    "disable",
    "status",
  ]);
});
