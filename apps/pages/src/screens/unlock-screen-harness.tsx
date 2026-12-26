import {
  type SignInMethods,
  settingsSeams,
} from "@opensesame/app-core/lib/settings.js";
import {
  discardPendingImport,
  holdPendingImport,
  peekPendingImport,
} from "@opensesame/app-core/lib/vault/pending-import.js";
import type { UnlockMethodId } from "@opensesame/app-core/lib/vault/unlock-methods.js";
/**
 * The seams every UnlockScreen suite shares: the vault store's state and
 * methods, WebAuthn, guest, federation, identity, organisations, the provider
 * catalog, and the setup record. Imported by `UnlockScreen.test.tsx` and
 * `UnlockScreen.door.test.tsx`; each file resets it before every test.
 */
import {
  type BoundaryValue,
  type JsonObject,
  isFunction,
  overlapCast,
} from "@opensesame/os-domain";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { expect, vi } from "vitest";
import { unlockCeremonyStore } from "../lib/unlock-ceremony-store.js";

export type TestVaultState = {
  /** `unlocked` is the moment the unlock ceremony still holds this screen. */
  status: "empty" | "locked" | "unlocked";
  /** Active tomb id — `guest` is the isolated guest tomb (a keyless one
   *  unlocks by guest entry; one with enrolled keys offers them). */
  tomb?: string | null;
  header: {
    hint?: string;
    unlocks?: Record<string, JsonObject>;
    protection?: JsonObject;
  } | null;
  lockedOutUntil: number | null;
  failedAttempts: number;
  durable: boolean;
  awaitingSecondStep: boolean;
};

export type TestHostCheck = {
  ok: boolean;
  reason?: string;
  fixUrl?: string | null;
};

export type StoreMethod =
  | "create"
  | "createWithPasskey"
  | "createWithPin"
  | "unlock"
  | "unlockWithPin"
  | "unlockWithPasskey"
  | "unlockWithProtector"
  | "probeProtector"
  | "unlockWithHeldProtectorRoot"
  | "confirmTotp"
  | "cancelTotpChallenge"
  | "destroy"
  | "isUnlocked"
  | "activeTomb";

export type TestHarness = {
  state: TestVaultState;
  methods: UnlockMethodId[];
  preferred: UnlockMethodId;
  host: TestHostCheck;
  store: Record<StoreMethod, ReturnType<typeof vi.fn>>;
};

export const v = ((): TestHarness => {
  const state: TestVaultState = {
    status: "locked",
    tomb: null,
    header: null,
    lockedOutUntil: null,
    failedAttempts: 0,
    durable: true,
    awaitingSecondStep: false,
  };
  const methods: UnlockMethodId[] = ["password"];
  const preferred: UnlockMethodId = "password";
  const host: TestHostCheck = { ok: true };
  return {
    state,
    methods,
    preferred,
    host,
    store: {
      create: vi.fn(),
      createWithPasskey: vi.fn(),
      createWithPin: vi.fn(),
      unlock: vi.fn(),
      unlockWithPin: vi.fn(),
      unlockWithPasskey: vi.fn(),
      unlockWithProtector: vi.fn(),
      probeProtector: vi.fn(),
      unlockWithHeldProtectorRoot: vi.fn(),
      confirmTotp: vi.fn(),
      cancelTotpChallenge: vi.fn(),
      destroy: vi.fn(),
      isUnlocked: vi.fn(() => false),
      activeTomb: vi.fn(() => null),
    },
  };
})();

import { vaultHooksSeams } from "../lib/vault/hooks.js";
export const originalVaultHooksSeams = { ...vaultHooksSeams };
Object.assign(vaultHooksSeams, {
  useVault: () => v.state,
  useVaultStore: () => v.store,
});

import { unlockMethodsSeams } from "@opensesame/app-core/lib/vault/unlock-methods.js";
import { webauthnHostSeams } from "@opensesame/app-core/lib/vault/webauthn-host.js";
export const originalUnlockMethodsSeams = { ...unlockMethodsSeams };
Object.assign(unlockMethodsSeams, {
  listAvailableUnlockMethods: () => v.methods,
  preferredUnlockMethod: () => v.preferred,
});
Object.assign(webauthnHostSeams, {
  checkWebauthnHost: () => v.host,
  describeWebauthnError: (error: BoundaryValue) =>
    `webauthn: ${error instanceof Error ? error.message : String(error)}`,
});

import { guestAuthSeams } from "@opensesame/app-core/lib/guest-auth.js";
export const continueAsGuest = vi.fn();
export const resumeGuestSession = vi.fn();
Object.assign(guestAuthSeams, { continueAsGuest, resumeGuestSession });

import { federationSeams } from "@opensesame/app-core/lib/federation.js";
export const beginSignIn = vi.fn();
export const UPSTREAM = {
  id: "shoo",
  displayName: "Shoo",
  issuer: "https://shoo.dev",
  accountKind: "Google",
};
/** Tests that need a different default upstream (e.g. the dev mock) swap this. */
export const upstreamHolder = { current: UPSTREAM };
Object.assign(federationSeams, {
  beginSignIn,
  defaultUpstream: () => upstreamHolder.current,
});

export const FEDERATED_BUTTON = `Continue with ${UPSTREAM.accountKind}`;

import { deviceIdentitySeams } from "@opensesame/app-core/lib/device-identity.js";
import type { IdentitySession } from "@opensesame/app-core/lib/identity.js";
import { identitySeams } from "@opensesame/app-core/lib/identity.js";
import { identityHookSeams } from "../bindings/identity.js";

identitySeams.identityBase = () => "http://127.0.0.1:18788";
export const endSession = vi.fn();
export type SessionHolder = { current: IdentitySession | null };
export const sessionHolder: SessionHolder = { current: null };
identityHookSeams.useIdentitySession = () => sessionHolder.current;
identitySeams.endSession = endSession;

import { orgSeams } from "@opensesame/app-core/lib/orgs.js";
export const lookupOrgTenant = vi.fn();
export const lookupOrgByDomain = vi.fn();
Object.assign(orgSeams, { lookupOrgTenant, lookupOrgByDomain });

import { providersSeams } from "@opensesame/app-core/lib/providers.js";
export const listFederatedProviders = vi.fn();
export const requestEmailMagicLink = vi.fn();
/**
 * The catalog the screen asked for has arrived and been drawn. Waiting for the
 * call (`toHaveBeenCalled`) is not waiting for the answer: until it settles the
 * screen shows only the compiled-in road, and a click or a read of a catalog
 * row before then races the fetch, which a loaded runner loses.
 */
export async function catalogSettled(): Promise<void> {
  await act(async () => {
    await Promise.allSettled(
      listFederatedProviders.mock.results.map((result) => result.value),
    );
  });
}
Object.assign(providersSeams, {
  listFederatedProviders,
  requestEmailMagicLink,
});

import { SETUP_PANEL_FIXTURE } from "./capabilities/setup-panel-fixture.js";
import { setupScreenDependencies } from "./SetupScreen.js";
import { unlockScreenDependencies } from "./UnlockScreen.js";

// Setup is never a gate (ADR 0090); this suite tests the unlock form and handoff.
export const identityBaseHolder = { current: "http://127.0.0.1:18788" };
deviceIdentitySeams.remoteIdentityApi = () => identityBaseHolder.current;
/** What setup left as the ways in — the screen reads this, not the URL. */
export type WaysInHolder = { current: SignInMethods };
export const waysInHolder: WaysInHolder = {
  current: { builtin: true, providers: [] },
};
// The provider bar reads the same list the ceremony writes.
const { loadSettings } = settingsSeams;
Object.assign(settingsSeams, {
  loadSettings: () => ({ ...loadSettings(), signIn: waysInHolder.current }),
});
export const completeSetup = vi.fn<() => Promise<void>>();
/** The setup record: null is a device nobody has set up — the front door. */
export type SetupHolder = {
  current: ReturnType<typeof unlockScreenDependencies.loadSetup>;
};
export const setupHolder: SetupHolder = { current: null };
export const ANSWERED: NonNullable<SetupHolder["current"]> = {
  completedAt: "2026-09-12T00:00:00.000Z",
  ways: ["builtin"],
  service: false,
  joined: false,
  skipped: [],
};
Object.assign(unlockScreenDependencies, {
  loadSetup: () => setupHolder.current,
  currentSession: () => null,
  noWayIn: () =>
    !waysInHolder.current.builtin &&
    waysInHolder.current.providers.length === 0 &&
    identityBaseHolder.current.trim() === "",
});
Object.assign(setupScreenDependencies, {
  // The ceremony's own behaviour is covered in SetupScreen.test.tsx; these
  // tests only care that it is reached and handed back from.
  completeSetup,
  // Every tab after `capabilities` is a `setup-panel` contribution from the
  // capability that owns it. Nothing is activated in jsdom, so the suite
  // registers the same three panels their runtimes do — otherwise a road
  // that lands on a named tab (the no-way-in notice opens `identity`) has
  // nowhere to land.
  useSetupPanels: () => SETUP_PANEL_FIXTURE,
});

export const STRONG = "correct horse battery staple";

/**
 * Waits until the passkey ceremony ran `calls` times and the form has left
 * busy: the form drops a submit made while busy, so a retry must wait.
 */
export async function passkeySettled(calls: number): Promise<void> {
  await waitFor(() => {
    expect(v.store.unlockWithPasskey).toHaveBeenCalledTimes(calls);
    expect(submitButton().getAttribute("aria-busy")).toBe("false");
  });
}

export function submitButton(): HTMLButtonElement {
  // Scoped to the unlock form: on an existing vault the sign-in panel below it
  // carries a submit button of its own (the identifier field's "Continue").
  const form = document.querySelector<HTMLElement>(".unlock__form");
  if (!form) throw new Error("unlock form not found");
  const buttons = within(form)
    .getAllByRole("button")
    .filter((el) => el.getAttribute("type") === "submit");
  if (buttons.length !== 1) throw new Error("submit button not found");
  return overlapCast(buttons[0]);
}

export function masterInput(): HTMLInputElement {
  return overlapCast(screen.getByLabelText(/Master password|^Password$/));
}

export function chooseSealMethod(name: string): void {
  fireEvent.click(screen.getByRole("tab", { name }));
}

/**
 * First run: leave sign-in for the passkey seal, or noop when already there.
 * The seal mounts only after setup is answered. That record is written by
 * `completeSetup`, awaited inside `act`, so React paints the seal after the
 * write finishes. A held file is set down and picked back up so the screen,
 * which reads the record on render, paints the seal.
 */
export async function goLocalOnly(): Promise<void> {
  // Callers must await this. The seal heading can appear only after the
  // setup write flushes; querying passkey tabs before that reads the door.
  if (screen.queryByRole("heading", { name: "Use a passkey" })) {
    await act(async () => {});
    return;
  }
  const passkey = screen.queryByRole("button", {
    name: "Use a passkey instead",
  });
  if (passkey) {
    fireEvent.click(passkey);
    return;
  }
  const held = peekPendingImport();
  if (!held) {
    // Nothing is pending. discardPendingImport does not notify on an empty
    // record, so the screen would never re-read loadSetup(). completeSetup
    // writes the answered record; awaiting it inside act flushes that paint
    // after the write, not before it.
    await act(async () => {
      await completeSetup();
    });
    return;
  }
  const local = screen.queryByRole("button", {
    name: "Use without an account",
  });
  if (local) {
    // The click switches onto the seal road. Answer setup first so the
    // record exists when that paint reads it.
    await act(async () => {
      await completeSetup();
    });
    fireEvent.click(local);
    return;
  }
  // The store skips a notify whose snapshot is the same file, so the screen
  // would never re-read the answered record. Write it first, then set the
  // file down and pick it back up.
  await act(async () => {
    await completeSetup();
  });
  act(() => {
    discardPendingImport();
  });
  act(() => {
    holdPendingImport(held);
  });
}

/** First run, signing in: a link on the create page where a provider exists. */
export function goFirstRunSignIn(): void {
  fireEvent.click(screen.getByRole("button", { name: "Sign in instead" }));
}

export function userMenuTrigger(): HTMLElement {
  return screen.getByRole("button", { name: /Signed in as / });
}

export function openSignIn(): void {
  fireEvent.click(userMenuTrigger());
  fireEvent.click(screen.getByRole("menuitem", { name: "Sign in" }));
}

export function identifierInput(): HTMLInputElement {
  return overlapCast(screen.getByLabelText("Email or organization"));
}

export function submitIdentifier(value: string): void {
  fireEvent.change(identifierInput(), { target: { value } });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
}

// Every unlock screen now fetches the catalog and can start a leg, not just
// first run, so the federation seams need a known state before every test in
// this file rather than inside the one block that used to be the sole caller.
/** Every suite starts from the same device: no note, no catalog, no record. */

function ensureMemoryLocalStorage(): void {
  if (globalThis.localStorage && isFunction(globalThis.localStorage.getItem)) {
    return;
  }
  const store = new Map<string, string>();
  const memory: Storage = {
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
  };
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    enumerable: true,
    value: memory,
  });
}

let restorePasskeyHandshake: (() => void) | null = null;

function restorePasskeyHandshakeStubs(): void {
  restorePasskeyHandshake?.();
  restorePasskeyHandshake = null;
}

/**
 * WebAuthn surface for a first-run submit under jsdom. Only `credentials`
 * is patched on the existing `navigator`, and both stubs are put back
 * on the next reset — `unstubAllGlobals` would drop other suites' stubs.
 */
export function stubPasskeyCreateHandshake(): void {
  restorePasskeyHandshakeStubs();
  const restores: Array<() => void> = [];
  restorePasskeyHandshake = () => {
    for (const restore of restores.reverse()) restore();
  };
  const previousCredential = Object.getOwnPropertyDescriptor(
    globalThis,
    "PublicKeyCredential",
  );
  const passkeyCredentialApi = Object.assign(
    function passkeyCredentialApi() {},
    {
      getClientCapabilities: async () => ({}),
    },
  );
  Object.defineProperty(globalThis, "PublicKeyCredential", {
    configurable: true,
    enumerable: true,
    writable: true,
    value: passkeyCredentialApi,
  });
  restores.push(() => {
    if (previousCredential) {
      Object.defineProperty(
        globalThis,
        "PublicKeyCredential",
        previousCredential,
      );
    } else {
      delete (globalThis as { PublicKeyCredential?: unknown })
        .PublicKeyCredential;
    }
  });
  const credentials = {
    create: vi.fn((options?: CredentialCreationOptions) => {
      return new Promise<Credential | null>((_resolve, reject) => {
        const signal = options?.signal;
        if (signal?.aborted) {
          reject(new DOMException("Aborted", "AbortError"));
          return;
        }
        signal?.addEventListener(
          "abort",
          () => {
            reject(new DOMException("Aborted", "AbortError"));
          },
          { once: true },
        );
      });
    }),
    get: vi.fn(),
  };
  const nav = globalThis.navigator;
  if (nav) {
    const previous = Object.getOwnPropertyDescriptor(nav, "credentials");
    Object.defineProperty(nav, "credentials", {
      configurable: true,
      enumerable: true,
      writable: true,
      value: credentials,
    });
    restores.push(() => {
      if (previous) Object.defineProperty(nav, "credentials", previous);
      else delete (nav as { credentials?: unknown }).credentials;
    });
  }
}

export function resetUnlockHarness(): void {
  restorePasskeyHandshakeStubs();
  unlockCeremonyStore.reset();
  // A sign-out or a switch leaves a one-shot note for the next unlock screen;
  // one test's note must never open another's sign-in panel.
  ensureMemoryLocalStorage();
  sessionStorage.clear();
  localStorage.clear();
  continueAsGuest.mockReset();
  continueAsGuest.mockResolvedValue(undefined);
  resumeGuestSession.mockReset();
  resumeGuestSession.mockResolvedValue(undefined);
  beginSignIn.mockReset();
  // Real sign-in navigates away and never settles; a pending promise is the
  // honest stand-in.
  beginSignIn.mockReturnValue(new Promise(() => {}));
  lookupOrgTenant.mockReset();
  lookupOrgByDomain.mockReset();
  lookupOrgByDomain.mockResolvedValue(null);
  requestEmailMagicLink.mockReset();
  requestEmailMagicLink.mockResolvedValue("sent");
  listFederatedProviders.mockReset();
  // No catalog is the default: every expectation below that names the single
  // fallback button is the empty-catalog path (an unreachable or older
  // Identity API).
  listFederatedProviders.mockResolvedValue([]);
  endSession.mockReset();
  identityBaseHolder.current = "http://127.0.0.1:18788";
  waysInHolder.current = { builtin: true, providers: [] };
  completeSetup.mockReset();
  // Answering — or skipping — the ceremony writes the record, which is what
  // retires the front door; the mock keeps that half of the contract.
  completeSetup.mockImplementation(async () => {
    setupHolder.current = ANSWERED;
  });
  setupHolder.current = null;
  sessionHolder.current = null;
  upstreamHolder.current = UPSTREAM;
  stubPasskeyCreateHandshake();
}
