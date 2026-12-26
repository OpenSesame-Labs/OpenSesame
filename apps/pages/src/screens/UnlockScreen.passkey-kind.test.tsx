/** @vitest-environment jsdom */
import { listNotices } from "@opensesame/app-core/lib/notices.js";
import * as webauthnPrf from "@opensesame/app-core/lib/vault/protection/adapters/webauthn-prf.js";
import { PrfCeremonyError } from "@opensesame/app-core/lib/vault/protection/adapters/webauthn-prf-output.js";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UnlockScreen } from "./UnlockScreen.js";
import {
  ANSWERED,
  goLocalOnly,
  resetUnlockHarness,
  setupHolder,
  stubPasskeyCreateHandshake,
  submitButton,
  v,
} from "./unlock-screen-harness.js";

beforeEach(resetUnlockHarness);

async function renderFirstRunSeal() {
  // The seal reads setup on render. Answer it before the passkey tabs are queried.
  setupHolder.current = ANSWERED;
  const view = render(<UnlockScreen />);
  await goLocalOnly();
  return view;
}

/**
 * Sealing a new vault names where its passkey lives: a PC that offers Windows
 * Hello first never reaches a security key plugged in beside it.
 */
describe("UnlockScreen — first run, which authenticator", () => {
  beforeEach(() => {
    setupHolder.current = ANSWERED;
    v.state = {
      status: "empty",
      header: null,
      lockedOutUntil: null,
      failedAttempts: 0,
      durable: true,
      awaitingSecondStep: false,
    };
    v.methods = ["password"];
    v.preferred = "password";
    v.host = { ok: true };
    // WebAuthn present with the capability probe still unanswered: the road
    // stays while PRF is unknown. Tests that need another answer re-stub.
    for (const fn of Object.values(v.store)) fn.mockReset();
    v.store.createWithPasskey.mockResolvedValue(undefined);
    v.store.createWithPin.mockResolvedValue(undefined);
    stubPasskeyCreateHandshake();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("seals on this device unless a security key is chosen", async () => {
    await renderFirstRunSeal();
    const kinds = screen.getByRole("tablist", { name: "Passkey on" });
    expect(kinds.querySelector("[aria-selected=true]")?.textContent).toBe(
      "This device",
    );
    fireEvent.click(submitButton());
    await waitFor(() =>
      expect(v.store.createWithPasskey).toHaveBeenCalledTimes(1),
    );
    expect(v.store.createWithPasskey).toHaveBeenLastCalledWith(
      expect.any(AbortSignal),
      { attachment: "platform" },
      expect.objectContaining({ credential: expect.any(Promise) }),
    );

    fireEvent.click(screen.getByRole("tab", { name: "Security key" }));
    expect(
      screen
        .getByRole("tab", { name: "Security key" })
        .getAttribute("aria-selected"),
    ).toBe("true");
    fireEvent.click(submitButton());
    await waitFor(() =>
      expect(v.store.createWithPasskey).toHaveBeenCalledTimes(2),
    );
    expect(v.store.createWithPasskey).toHaveBeenLastCalledWith(
      expect.any(AbortSignal),
      { attachment: "cross-platform" },
      expect.objectContaining({ credential: expect.any(Promise) }),
    );
  });

  it("draws no PIN seal tab on first run", async () => {
    await renderFirstRunSeal();
    expect(screen.getByRole("tablist", { name: "Passkey on" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "PIN" })).toBeNull();
  });

  function sealOnce() {
    fireEvent.click(submitButton());
  }

  it("steps past an authenticator that cannot answer PRF without an error", async () => {
    v.store.createWithPasskey.mockRejectedValue(
      new PrfCeremonyError("prf_missing_output", "no PRF"),
    );
    await renderFirstRunSeal();
    sealOnce();
    // This device could not seal: the form is on Security key, ready to go again.
    await waitFor(() =>
      expect(
        screen
          .getByRole("tab", { name: "Security key" })
          .getAttribute("aria-selected"),
      ).toBe("true"),
    );
    expect(document.querySelector(".status-mark")).toBeNull();
    const ids = listNotices().map((entry) => entry.id);
    expect(ids).not.toContain("unlock:error");
    const note = listNotices().find((n) => n.id === "unlock:authenticator");
    expect(note?.tone).toBe("info");
    expect(note?.body).toMatch(/security key/i);

    // The key cannot either. Stay on it: this device already failed, and
    // flipping back would loop the same two classes.
    sealOnce();
    await waitFor(() =>
      expect(v.store.createWithPasskey).toHaveBeenCalledTimes(2),
    );
    await waitFor(() => expect(submitButton().disabled).toBe(false));
    expect(
      screen
        .getByRole("tab", { name: "Security key" })
        .getAttribute("aria-selected"),
    ).toBe("true");
    expect(v.store.createWithPasskey).toHaveBeenLastCalledWith(
      expect.any(AbortSignal),
      { attachment: "cross-platform" },
      expect.objectContaining({ credential: expect.any(Promise) }),
    );
    expect(listNotices().map((entry) => entry.id)).not.toContain(
      "unlock:error",
    );
    expect(
      listNotices().find((n) => n.id === "unlock:authenticator")?.body,
    ).toMatch(/neither/i);

    sealOnce();
    await waitFor(() =>
      expect(v.store.createWithPasskey).toHaveBeenCalledTimes(3),
    );
    await waitFor(() => expect(submitButton().disabled).toBe(false));
    expect(
      screen
        .getByRole("tab", { name: "Security key" })
        .getAttribute("aria-selected"),
    ).toBe("true");
    expect(v.store.createWithPasskey).toHaveBeenLastCalledWith(
      expect.any(AbortSignal),
      { attachment: "cross-platform" },
      expect.objectContaining({ credential: expect.any(Promise) }),
    );
  });

  it("clears the fallback notice when another attachment is chosen", async () => {
    v.store.createWithPasskey
      .mockRejectedValueOnce(
        new PrfCeremonyError("prf_missing_output", "no PRF"),
      )
      .mockImplementationOnce(() => new Promise(() => {}));
    await renderFirstRunSeal();
    sealOnce();
    await waitFor(() =>
      expect(
        screen
          .getByRole("tab", { name: "Security key" })
          .getAttribute("aria-selected"),
      ).toBe("true"),
    );
    sealOnce();
    fireEvent.click(screen.getByRole("tab", { name: "This device" }));
    expect(listNotices().map((entry) => entry.id)).not.toContain(
      "unlock:authenticator",
    );
  });

  it("clears the fallback notice on another attachment and on unmount", async () => {
    v.store.createWithPasskey.mockRejectedValue(
      new PrfCeremonyError("prf_missing_output", "no PRF"),
    );
    const view = await renderFirstRunSeal();
    sealOnce();
    await waitFor(() =>
      expect(
        listNotices().some((entry) => entry.id === "unlock:authenticator"),
      ).toBe(true),
    );
    fireEvent.click(screen.getByRole("tab", { name: "This device" }));
    expect(listNotices().map((entry) => entry.id)).not.toContain(
      "unlock:authenticator",
    );
    sealOnce();
    await waitFor(() =>
      expect(
        listNotices().some((entry) => entry.id === "unlock:authenticator"),
      ).toBe(true),
    );
    view.unmount();
    expect(listNotices().map((entry) => entry.id)).not.toContain(
      "unlock:authenticator",
    );
  });

  it("does not offer a passkey where the browser has no PRF at all", async () => {
    vi.unstubAllGlobals();
    vi.spyOn(webauthnPrf, "webauthnPrfCapabilities").mockResolvedValue({
      availability: {
        implementation: "implemented",
        runtime: "unavailable",
        authorization: "not-required",
        reasonCode: "prf_extension_unavailable",
      },
      details: {
        credentialsApi: true,
        publicKeyCredential: true,
        hostOk: true,
        extensionPrf: false,
        usablePrfOutput: false,
        prfExtensionAdvertised: false,
      },
    });
    await renderFirstRunSeal();
    await waitFor(() =>
      expect(screen.queryByRole("tab", { name: "Passkey" })).toBeNull(),
    );
    // Host WebAuthn can be fine while the PRF probe says no. The seal stays shut.
    expect(submitButton().disabled).toBe(true);
    fireEvent.click(submitButton());
    expect(v.store.createWithPasskey).not.toHaveBeenCalled();
    stubPasskeyCreateHandshake();
    expect(screen.queryByRole("tab", { name: "PIN" })).toBeNull();
  });

  it("does not offer a passkey where WebAuthn is absent", async () => {
    vi.unstubAllGlobals();
    vi.stubGlobal("PublicKeyCredential", undefined);
    await renderFirstRunSeal();
    await waitFor(() =>
      expect(screen.queryByRole("tab", { name: "Passkey" })).toBeNull(),
    );
    expect(screen.queryByRole("tab", { name: "PIN" })).toBeNull();
  });
});
