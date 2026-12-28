// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";

async function mount() {
  vi.resetModules();
  vi.stubGlobal("crypto", webcrypto);
  const { useClientAtRestKeys, openFromRest } = await import(
    "@opensesame/browser-at-rest"
  );
  useClientAtRestKeys(() =>
    crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
      "encrypt",
      "decrypt",
    ]),
  );
  const html = readFileSync("entrypoints/popup/index.html", "utf8");
  document.body.innerHTML = new DOMParser().parseFromString(
    html,
    "text/html",
  ).body.innerHTML;
  const set = vi.fn().mockResolvedValue(undefined);
  const sendMessage = vi.fn().mockResolvedValue({ health: { ok: true } });
  vi.stubGlobal("browser", {
    storage: { local: { get: async () => ({}), set } },
    runtime: { sendMessage },
  });
  await import("../entrypoints/popup/main");
  const input = document.querySelector("input");
  const form = document.querySelector("form");
  if (!input || !form) throw new Error("Host form missing");
  await vi.waitFor(() => expect(input.disabled).toBe(false));
  return { input, form, set, sendMessage, openFromRest };
}

afterEach(() => vi.unstubAllGlobals());

it("keeps the saved confirmation visible alongside the latest health result", async () => {
  const { form, input, set, sendMessage, openFromRest } = await mount();
  sendMessage.mockResolvedValueOnce({ health: { ok: false } });
  form.requestSubmit();
  form.requestSubmit();
  await vi.waitFor(() =>
    expect(document.body.textContent).toContain("Start the local server"),
  );
  expect(document.body.textContent).toContain("Address saved.");
  expect(set).toHaveBeenCalledTimes(1);
  const sealed = set.mock.calls[0]?.[0].hostApiBase;
  expect(sealed).not.toBe(input.value);
  await expect(
    openFromRest("chrome.storage.local", "hostApiBase", sealed),
  ).resolves.toBe(input.value);
});

it("focuses invalid input, keeps an unsaved address after a failure, and lets the user retry", async () => {
  const { form, input, set } = await mount();
  input.value = "https://example.com";
  form.requestSubmit();
  expect(document.activeElement).toBe(input);
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(set).not.toHaveBeenCalled();
  input.value = "http://localhost:8989";
  set.mockRejectedValueOnce(new Error("storage unavailable"));
  form.requestSubmit();
  await vi.waitFor(() =>
    expect(document.body.textContent).toContain("Couldn’t save"),
  );
  expect(input.value).toBe("http://localhost:8989");
  expect(input.readOnly).toBe(false);
  form.requestSubmit();
  await vi.waitFor(() =>
    expect(document.body.textContent).toContain("Address saved."),
  );
  expect(input.hasAttribute("aria-invalid")).toBe(false);
});
