import { describe, expect, it, vi } from "vitest";
import {
  CONSENT_POPUP_TIMEOUT_MS,
  openLinearConsentPopup,
} from "./linear-consent-popup-arming.mjs";
import { knownLinearStatusCodes } from "./linear-consent-status.mjs";

function pendingConsent(closed = false) {
  const click = { resolved: false };
  const popup = {
    waitForURL: vi.fn(() => {
      click.resolvedAtWait = click.resolved;
      click.navigation = Promise.withResolvers();
      return click.navigation.promise;
    }),
  };
  if (closed) popup.isClosed = () => true;
  const waitForEvent = vi.fn().mockResolvedValue(popup);
  const button = {
    click: () =>
      new Promise((resolve) => {
        click.finish = vi.fn(() => {
          click.resolved = true;
          resolve();
        });
      }),
  };
  const observe = (opened) => {
    click.observedWhilePending = opened === popup && !click.resolved;
  };
  const pending = openLinearConsentPopup(
    { waitForEvent },
    button,
    closed ? observe : undefined,
  );
  return { pending, waitForEvent, popup, click };
}

describe("openLinearConsentPopup", () => {
  it("is a function", () => {
    expect(openLinearConsentPopup.name).toBe("openLinearConsentPopup");
  });
  it("schedules waitForURL before the consent click resolves", async () => {
    const { pending, waitForEvent, popup, click } = pendingConsent();
    await Promise.resolve();
    expect(click.resolved).toBe(false);
    expect(click.finish).toBeTruthy();
    const { waitForURL } = popup;
    expect(waitForURL).toHaveBeenCalled();
    expect(click.resolvedAtWait).toBe(false);
    const [url, options] = waitForURL.mock.calls[0];
    expect(url).toBe("https://linear.app/oauth/authorize?**");
    const timeout = CONSENT_POPUP_TIMEOUT_MS;
    expect(options).toEqual({ timeout, waitUntil: "commit" });
    expect(timeout).toBe(60_000);
    expect(waitForEvent.mock.calls[0]).toEqual(["popup", { timeout }]);
    click.navigation.resolve();
    click.finish();
    expect(await pending).toBe(popup);
    expect(waitForURL).toHaveBeenCalledBefore(click.finish);
  });
  it("reports a superseded close that rejects before the click resolves", async () => {
    const { pending, click } = pendingConsent(true);
    await Promise.resolve();
    expect(click.resolved).toBe(false);
    expect(click.observedWhilePending).toBe(true);
    expect(click.navigation?.reject).toBeTruthy();
    expect(click.finish).toBeTruthy();
    click.navigation.reject(new Error("page closed"));
    click.finish();
    await expect(pending).rejects.toThrow(/page closed/);
  });
});

function codes(...labels) {
  return knownLinearStatusCodes(
    labels.map((label) => ({
      getAttribute: (name) => (name === "aria-label" ? label : null),
    })),
  );
}

describe("bounded Linear status diagnostics", () => {
  it("distinguishes exact lease/wait endings without retaining decorated or arbitrary errors", () => {
    const result = codes(
      "lease aborted",
      "Provider authorization was cancelled or expired",
      "lease aborted synthetic-credential",
      "Provider authorization was cancelled or expired?state=private",
      { toString: () => "lease aborted" },
    );
    expect(result).toEqual(["capability-lease-ended", "provider-wait-ended"]);
  });
  it("separates exact prep/ownership failures and deduplicates their safe codes", () => {
    const busy = "Finish the current Linear sign-in first";
    const result = codes(
      busy,
      "Provider sign-in selection changed",
      busy,
      "Reconnect the original Linear workspace to recover its webhook",
    );
    expect(result).toEqual([
      "selection-changed",
      "sign-in-already-running",
      "wrong-recovery-workspace",
    ]);
  });
  it("does not retain unknown, credential-bearing, partial or callback text", () => {
    const result = codes(
      "api-key synthetic-secret",
      "Finish the current Linear sign-in first?code=private&state=private",
      "https://linear.app/oauth/authorize?code=private",
      "Saved Linear connector not found extra-secret",
      null,
      "__proto__",
    );
    expect(result).toEqual([]);
    expect(JSON.stringify(result)).not.toContain("private");
  });
  it("distinguishes missing storage and reused windows from unrelated statuses", () => {
    const result = codes(
      "Linear OAuth requires durable browser storage; enable browser storage or use an API key",
      "This provider authorization window was already used",
      "Linear authorization incomplete",
    );
    expect(result).toEqual([
      "durable-storage-unavailable",
      "popup-already-used",
    ]);
  });
});
it("distinguishes fixed authorization bounds without exporting request or decorated values", () => {
  const invalid = "Invalid provider authorization URL";
  const expired = "Provider authorization request expired";
  const excessive = "Provider authorization request exceeds allowed lifetime";
  const result = codes(
    invalid,
    expired,
    excessive,
    `${invalid} https://private.example/?state=secret`,
    `${expired} 1792000000000`,
    `${excessive} token=private`,
  );
  expect(result).toEqual([
    "authorization-lifetime-excessive",
    "authorization-request-expired",
    "authorization-url-invalid",
  ]);
});
