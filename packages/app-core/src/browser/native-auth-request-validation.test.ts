/** Original popup request boundary; Window double, not physical Chromium closure proof. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { reserveNativeAuthPopup } from "./native-auth-session.js";

const NOW = 1_792_000_000_000;
function browser() {
  const events = new EventTarget();
  const popup = {
    opener: {},
    close: vi.fn(),
    location: { href: "about:blank", replace: vi.fn() },
  };
  vi.stubGlobal("window", {
    location: new URL("https://app.example/"),
    open: () => popup,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  });
  vi.stubGlobal("crossOriginIsolated", false);
  return { opened: popup, popup: reserveNativeAuthPopup() };
}
const authorizationUrl = "https://provider.example/authorize";
function request(offset: number) {
  return {
    authorizationUrl,
    expectedOrigin: "https://provider.example",
    state: "a".repeat(64),
    expiresAt: NOW + offset,
  };
}
function refusal(offset: number) {
  return offset <= 0
    ? "Provider authorization request expired"
    : "Provider authorization request exceeds allowed lifetime";
}
function expectClosed(opened: ReturnType<typeof browser>["opened"]) {
  expect(opened.location.replace).not.toHaveBeenCalled();
  expect(opened.close).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it.each([1, 599999, 600000])(
  "admits %ims within the unchanged ten-minute request boundary",
  async (offset) => {
    const { opened, popup } = browser();
    const waiting = popup.waitWebMessage(request(offset));
    expect(opened.location.replace).toHaveBeenCalledExactlyOnceWith(
      authorizationUrl,
    );
    const cancelled = expect(waiting).rejects.toThrow(
      "Provider authorization was cancelled or expired",
    );
    popup.cancel();
    await cancelled;
    expect(vi.getTimerCount()).toBe(0);
  },
);
it.each([-1, 0, 630001])(
  "rejects %ims at the original request bounds with exact fixed reason",
  async (offset) => {
    const { opened, popup } = browser();
    const pending = popup.waitWebMessage(request(offset));
    await expect(pending).rejects.toThrow(refusal(offset));
    expectClosed(opened);
  },
);
it.each([1, 1799999, 1800000])(
  "admits %ims within the unchanged thirty-minute device/redirect boundary",
  (offset) => {
    const { opened, popup } = browser();
    const consent = popup.showRedirectConsent(request(offset));
    expect(opened.location.replace).toHaveBeenCalledExactlyOnceWith(
      authorizationUrl,
    );
    consent.close();
    expect(vi.getTimerCount()).toBe(0);
  },
);
it.each([-1, 0, 1830001])(
  "rejects %ims at the unchanged device/redirect bounds",
  (offset) => {
    const { opened, popup } = browser();
    expect(() => popup.showRedirectConsent(request(offset))).toThrow(
      refusal(offset),
    );
    expectClosed(opened);
  },
);
async function expectInvalid(
  change: Partial<ReturnType<typeof request>>,
  field: string,
  ...hidden: string[]
) {
  const { opened, popup } = browser();
  const outcome = await popup
    .waitWebMessage({ ...request(60000), ...change })
    .then(
      () => "",
      (error) => String(error),
    );
  expect(outcome).toBe(`Error: Invalid provider authorization ${field}`);
  for (const value of hidden) expect(outcome).not.toContain(value);
  expect(opened.location.replace).not.toHaveBeenCalled();
}

it.each([
  "not a URL private-token",
  "https://operator:private-token@provider.example/authorize",
  "http://provider.example/authorize",
])("rejects an invalid URL without exporting its value", (invalidUrl) =>
  expectInvalid({ authorizationUrl: invalidUrl }, "URL", "private-token"),
);
it("preserves invalid-state rejection without exposing its source or an expiry number", async () => {
  await expectInvalid(
    { state: "private\nstate" },
    "state",
    String(NOW),
    "private",
  );
});
