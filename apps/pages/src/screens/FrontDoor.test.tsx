import { deviceIdentitySeams } from "@opensesame/app-core/lib/device-identity.js";
import { federationSeams } from "@opensesame/app-core/lib/federation.js";
import {
  FRESH_GUEST_SIGN_OUT_MESSAGE,
  FRESH_GUEST_STATUS_UNKNOWN_MESSAGE,
  guestAuthSeams,
} from "@opensesame/app-core/lib/guest-auth.js";
import { identitySeams } from "@opensesame/app-core/lib/identity.js";
import type { PagesSettings } from "@opensesame/app-core/lib/settings.js";
import {
  defaultSignInMethods,
  settingsSeams,
} from "@opensesame/app-core/lib/settings.js";
import { resolveGuideTargetElement } from "@opensesame/app-core/tutorial/registry/targets.js";
import { isFunction } from "@opensesame/os-domain";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
/** @vitest-environment jsdom */
import { identityHookSeams } from "../bindings/identity.js";
import { expectInTray } from "../components/tray.test-support.js";

/**
 * The front door (ADR 0232): one form that makes a vault from a passkey, and
 * a link for every other start. No sign-in: a device with no vault has nothing
 * to sign in to. Its contract is the arrival — what is on the screen, in which
 * order, and where the keyboard lands — because the links only open screens
 * other suites cover. The form's own contract is `CreateVaultForm.test.tsx`.
 */

const state = { identityApi: "" };
const originalSettingsSeams = { ...settingsSeams };
Object.assign(settingsSeams, {
  loadSettings: (): PagesSettings => ({
    ...originalSettingsSeams.loadSettings(),
    identityApi: state.identityApi,
    signIn: defaultSignInMethods(),
  }),
});
Object.assign(identitySeams, {
  identityBase: () => state.identityApi,
});
Object.assign(identityHookSeams, {
  useIdentitySession: () => null,
});
Object.assign(deviceIdentitySeams, {
  remoteIdentityApi: () => state.identityApi,
});
Object.assign(federationSeams, {
  beginSignIn: vi.fn(() => new Promise<void>(() => {})),
  defaultUpstream: () => ({
    id: "shoo",
    displayName: "Shoo",
    issuer: "https://shoo.dev",
    accountKind: "Google",
  }),
  loadSession: () => null,
});
const continueAsGuest = vi.fn<() => Promise<void>>();
Object.assign(guestAuthSeams, { continueAsGuest });

import { FrontDoor } from "./FrontDoor.js";

function renderDoor(overrides: Partial<Parameters<typeof FrontDoor>[0]> = {}) {
  const props = {
    onOpenSetup: vi.fn(),
    onOpenJoin: vi.fn(),
    onUseDeviceKey: vi.fn(),
    ...overrides,
  };
  render(<FrontDoor {...props} />);
  return props;
}

function ensureMemoryLocalStorage(): void {
  if (globalThis.localStorage && isFunction(globalThis.localStorage.getItem)) {
    return;
  }
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    enumerable: true,
    value: {
      get length() {
        return store.size;
      },
      clear() {
        store.clear();
      },
      getItem(key: string) {
        const value = store.get(key);
        return value === undefined ? null : value;
      },
      key(index: number) {
        return [...store.keys()][index] ?? null;
      },
      removeItem(key: string) {
        store.delete(key);
      },
      setItem(key: string, value: string) {
        store.set(key, String(value));
      },
    } satisfies Storage,
  });
}

beforeEach(() => {
  ensureMemoryLocalStorage();
  state.identityApi = "";
  continueAsGuest.mockReset();
  continueAsGuest.mockResolvedValue(undefined);
  sessionStorage.clear();
  localStorage.clear();
});

afterEach(cleanup);

describe("the front door", () => {
  it("asks for a passkey and has one main button", () => {
    renderDoor();
    expect(
      screen.getByRole("heading", { level: 1, name: "Create your vault" }),
    ).toBeTruthy();
    expect(document.querySelector(".wordmark .wordmark__slots")).toBeTruthy();
    expect(screen.getByText(/No account or email needed/)).toBeTruthy();
    const card = document.querySelector(".door__card");
    expect(card?.textContent).not.toMatch(/\b(PRF|WebAuthn)\b/i);
    const prose = [...document.querySelectorAll(".door__card p:not(.wordmark)")]
      .map((p) => p.textContent?.trim())
      .filter(Boolean);
    expect(prose).toHaveLength(1);
    expect(prose[0]).toMatch(/passkey/i);
    expect(prose[0]).toContain("Recommended features turn on automatically.");
    expect(prose[0]?.split(/\s+/).length).toBeLessThanOrEqual(15);
    const mains = document.querySelectorAll("button.plain-key");
    expect([...mains].map((button) => button.textContent)).toEqual([
      "Create my vault",
    ]);
    const names = screen
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label") ?? button.textContent);
    // Document order is Tab order: the form, then the other ways to start.
    const order = [
      "Create my vault",
      "Try it without saving",
      "Import passwords from a file",
      "Join a session",
      "Choose a passkey device",
      "Choose features first",
    ].map((name) => names.indexOf(name));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    for (const name of ["Continue with Google", "Sign in instead"])
      expect(screen.queryByRole("button", { name })).toBeNull();
    expect(screen.queryByLabelText("Email or organization")).toBeNull();
  });

  it("lands the keyboard on the create button, even where an Identity API exists", () => {
    state.identityApi = "https://id.example.com";
    renderDoor();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Create my vault" }),
    );
  });

  it("opens each other way to start", () => {
    const onSignIn = vi.fn();
    const props = renderDoor({ onSignIn });
    for (const [name, opened] of [
      ["Choose features first", props.onOpenSetup],
      ["Join a session", props.onOpenJoin],
      ["Choose a passkey device", props.onUseDeviceKey],
      ["Sign in instead", onSignIn],
    ] as const) {
      fireEvent.click(screen.getByRole("button", { name }));
      expect(opened).toHaveBeenCalledTimes(1);
    }
  });

  it("keeps guest one press away, never behind another screen (AGENTS.md §5)", async () => {
    renderDoor();
    const skip = screen.getByRole("button", {
      name: "Try it without saving",
    });
    fireEvent.click(skip);
    expect(continueAsGuest).toHaveBeenCalledTimes(1);
    // The card is busy until the guest road settles, then it is free again.
    await waitFor(() => expect(skip.hasAttribute("disabled")).toBe(false));
    fireEvent.click(skip);
    expect(continueAsGuest).toHaveBeenCalledTimes(2);
  });

  it("says why when the guest road fails", async () => {
    continueAsGuest.mockRejectedValueOnce(new Error("Storage is full"));
    renderDoor();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Try it without saving",
      }),
    );
    await waitFor(() =>
      expect(screen.getByRole("img", { name: "Storage is full" })).toBeTruthy(),
    );
    await expectInTray("Storage is full");
  });

  it("tells a signed-in person to sign out before starting fresh", async () => {
    continueAsGuest.mockRejectedValueOnce(
      new Error(FRESH_GUEST_SIGN_OUT_MESSAGE),
    );
    renderDoor();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Try it without saving",
      }),
    );

    await expectInTray(FRESH_GUEST_SIGN_OUT_MESSAGE);
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
  });

  it("offers a retry beside the notice when the connection cannot be checked", async () => {
    continueAsGuest.mockRejectedValueOnce(
      new Error(FRESH_GUEST_STATUS_UNKNOWN_MESSAGE),
    );
    renderDoor();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Try it without saving",
      }),
    );

    await expectInTray(FRESH_GUEST_STATUS_UNKNOWN_MESSAGE);
    const retry = screen.getByRole("button", { name: "Try again" });
    const create = screen.getByRole("button", { name: "Create my vault" });
    expect(
      retry.compareDocumentPosition(create) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(retry);
    await waitFor(() => expect(continueAsGuest).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("names no deployment and no failure: a door that asks nothing reports nothing", () => {
    renderDoor();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/No way in/)).toBeNull();
    expect(screen.queryByText(/Deployment setup/)).toBeNull();
  });

  it("keeps a seat for the help key beside the theme key, in the card's corner (ADR 0166)", () => {
    renderDoor();
    const corner = document.querySelector(".door__theme");
    expect(corner).not.toBeNull();
    // The seat is empty here (no support capability in this suite) and takes
    // no room; with the capability the key is portalled into it.
    expect(corner?.querySelector(".gate-seat")).not.toBeNull();
    expect(
      screen.getAllByRole("button", {
        name: "Try it without saving",
      }),
    ).toHaveLength(1);
  });

  it("gives every control a tutorial can point at", () => {
    renderDoor();
    const skip = screen.getByRole("button", {
      name: "Try it without saving",
    });
    expect(resolveGuideTargetElement("unlock.guest")).toBe(skip);
    expect(resolveGuideTargetElement("unlock.setup")).toBe(
      screen.getByRole("button", { name: "Choose features first" }),
    );
    expect(resolveGuideTargetElement("setup.join")).toBe(
      screen.getByRole("button", { name: "Join a session" }),
    );
  });
});
