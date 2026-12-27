// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@opensesame/browser-at-rest", () => ({
  sealForRest: async () => "sealed",
  openFromRest: async () => null,
}));

async function mount() {
  vi.resetModules();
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
  return { input, form, set, sendMessage };
}

afterEach(() => vi.unstubAllGlobals());

it("keeps the saved confirmation visible alongside the latest health result", async () => {
  const { form, set, sendMessage } = await mount();
  sendMessage.mockResolvedValueOnce({ health: { ok: false } });
  form.requestSubmit();
  form.requestSubmit();
  await vi.waitFor(() =>
    expect(document.body.textContent).toContain("Start the Host API"),
  );
  expect(document.body.textContent).toContain("Host API saved.");
  expect(set).toHaveBeenCalledExactlyOnceWith({ hostApiBase: "sealed" });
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
    expect(document.body.textContent).toContain("Could not save"),
  );
  expect(input.value).toBe("http://localhost:8989");
  expect(input.readOnly).toBe(false);
  form.requestSubmit();
  await vi.waitFor(() =>
    expect(document.body.textContent).toContain("Host API saved."),
  );
  expect(input.hasAttribute("aria-invalid")).toBe(false);
});
