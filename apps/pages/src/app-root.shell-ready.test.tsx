/** @vitest-environment jsdom */
/**
 * The unlocked shell mounts once, under the unlocked vault's own generation.
 *
 * Unlocking bumps the composition to `vault:<tomb>`, and the change
 * coordinator revokes the previous generation's routes and wrappers before
 * activating them again. A contributed screen mounted before that pass ends
 * is unmounted by it — for the browser-local consent popup, that closed the
 * relying party's channel (`local_session_closed`). These tests drive the
 * default `useShellReady` through its seams, not a stubbed slot.
 */

import type { RouteContribution } from "@opensesame/app-core/lib/capabilities/runtime-contract.js";
import {
  type CompositionSnapshot,
  INITIAL_SNAPSHOT,
} from "@opensesame/app-core/lib/capabilities/store-types.js";
import type { EffectivePlan } from "@opensesame/capability-composition";
import { overlapCast } from "@opensesame/os-domain";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { createRef, useEffect, useSyncExternalStore } from "react";
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App, type AppSlots } from "./App.js";
import { planSettlingSeams } from "./bindings/capabilities.js";
import { shellReadySeams, useShellReady } from "./bindings/shell-ready.js";
import { unlockCeremonyStore } from "./lib/unlock-ceremony-store.js";
import { stubScreen } from "./lib/use-narrow.test-support.js";
import { UnlockLockV5 } from "./screens/unlock/UnlockLockV5.js";

const realSeams = { ...shellReadySeams };
const realSettling = { ...planSettlingSeams };
const listeners = new Set<() => void>();
const counts = { mounts: 0, unmounts: 0 };
const env = {
  status: "locked",
  snapshot: INITIAL_SNAPSHOT,
  activated: -1,
};

function planFor(vaultId: string | null): EffectivePlan {
  return overlapCast({ identity: { vaultId } });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Every double reads `env` through one subscription, as the real stores do. */
function useEnv<T>(read: () => T): T {
  return useSyncExternalStore(subscribe, read, read);
}

function publish(next: Partial<typeof env>) {
  act(() => {
    Object.assign(env, next);
    for (const listener of [...listeners]) listener();
  });
}

function snapshotAt(
  generation: number,
  vaultId: string | null,
): CompositionSnapshot {
  return { ...INITIAL_SNAPSHOT, generation, plan: planFor(vaultId) };
}

function Consent() {
  useEffect(() => {
    counts.mounts += 1;
    return () => {
      counts.unmounts += 1;
    };
  }, []);
  return <p>consent screen</p>;
}

const consentRoute: RouteContribution = {
  id: "identity.local-iam/authorize",
  path: "/identity/authorize",
  element: Consent,
  framed: false,
  order: 41,
};

const slots: Partial<AppSlots> = {
  hasAuthResponse: () => false,
  useVault: () => ({
    status: useEnv(() => env.status),
    tomb: "personal",
    guest: false,
  }),
  useTheme: () => {},
  useSessionGuards: () => {},
  useRouteContributions: () => [consentRoute],
  useUnlockEffects: () => [],
  useShellWrappers: () => [],
  recoverPendingFederatedLink: () => {},
  AppShell: ({ children }) => <div data-testid="app-shell">{children}</div>,
  UnlockScreen: () => <p>unlock screen stub</p>,
};

function renderConsent() {
  return render(
    <MemoryRouter initialEntries={["/identity/authorize?state=s"]}>
      <App slots={slots} />
    </MemoryRouter>,
  );
}

describe("shell after unlock", () => {
  beforeEach(() => {
    counts.mounts = 0;
    counts.unmounts = 0;
    Object.assign(env, {
      status: "locked",
      snapshot: snapshotAt(1, null),
      activated: 1,
    });
    shellReadySeams.useComposition = () => useEnv(() => env.snapshot);
    shellReadySeams.activatedGeneration = () => env.activated;
    shellReadySeams.subscribeActivated = subscribe;
  });

  afterEach(() => {
    cleanup();
    unlockCeremonyStore.reset();
    listeners.clear();
    Object.assign(shellReadySeams, realSeams);
  });

  it("does not mount consent during the null-plan window before activation", () => {
    renderConsent();
    publish({
      status: "unlocked",
      snapshot: { ...INITIAL_SNAPSHOT, generation: 1 },
      activated: 1,
    });
    expect(screen.queryByText("consent screen")).toBeNull();
    expect(counts.mounts).toBe(0);

    publish({ snapshot: snapshotAt(2, "personal"), activated: 1 });
    expect(screen.queryByText("consent screen")).toBeNull();
    expect(counts.unmounts).toBe(0);

    publish({ activated: 2 });
    expect(screen.getByText("consent screen")).toBeTruthy();
    expect(counts.mounts).toBe(1);
  });

  it("closes the shell on the render where a null plan becomes the vault plan", () => {
    const frames: Array<{
      ready: boolean;
      vaultId: string | null;
      gen: number;
      activated: number;
    }> = [];
    function Probe() {
      const ready = useShellReady(env.status, "personal");
      const plan = env.snapshot.plan;
      frames.push({
        ready,
        vaultId: plan?.identity.vaultId ?? null,
        gen: env.snapshot.generation,
        activated: env.activated,
      });
      return <p>{ready ? "ready" : "waiting"}</p>;
    }
    render(<Probe />);
    publish({
      status: "unlocked",
      snapshot: { ...INITIAL_SNAPSHOT, generation: 1 },
      activated: 1,
    });
    expect(screen.getByText("waiting")).toBeTruthy();
    frames.length = 0;
    publish({ snapshot: snapshotAt(2, "personal"), activated: 1 });
    expect(screen.getByText("waiting")).toBeTruthy();
    expect(
      frames.some(
        (frame) =>
          frame.vaultId === "personal" &&
          frame.activated !== frame.gen &&
          frame.ready,
      ),
    ).toBe(false);
  });

  it("does not mount a contributed screen until the unlocked vault's generation has activated", () => {
    renderConsent();
    expect(screen.getByText("unlock screen stub")).toBeTruthy();

    // The vault opened; the plan on screen is still the locked one.
    publish({ status: "unlocked" });
    expect(screen.queryByText("consent screen")).toBeNull();

    // The vault's generation resolved, and its activation pass is running.
    publish({ snapshot: snapshotAt(2, "personal") });
    expect(screen.queryByText("consent screen")).toBeNull();
    expect(counts.mounts).toBe(0);

    publish({ activated: 2 });
    expect(screen.getByText("consent screen")).toBeTruthy();
    expect(counts).toEqual({ mounts: 1, unmounts: 0 });
  });

  it("keeps the unlocked shell behind the door ceremony, and shows its skeleton before activation", () => {
    renderConsent();
    publish({
      status: "unlocked",
      snapshot: snapshotAt(2, "personal"),
      activated: 2,
    });
    act(() => unlockCeremonyStore.begin());
    // The vault is already mounted behind the unlock gate: the doors reveal
    // it instead of a blank canvas. The gate stays on top until they finish.
    expect(screen.getByTestId("app-shell")).toBeTruthy();
    expect(screen.getByText("consent screen")).toBeTruthy();
    expect(screen.getByText("unlock screen stub")).toBeTruthy();

    act(() => unlockCeremonyStore.end());
    expect(screen.queryByText("unlock screen stub")).toBeNull();
    expect(screen.getByTestId("app-shell")).toBeTruthy();
  });

  it("shows the shell skeleton rather than null while the vault's generation activates", () => {
    renderConsent();
    publish({ status: "unlocked", snapshot: snapshotAt(2, "personal") });
    expect(document.querySelector(".vault-skeleton")).toBeTruthy();
    expect(screen.queryByText("unlock screen stub")).toBeNull();
  });

  it("keeps the screen mounted through a later generation, and waits again after a lock", () => {
    renderConsent();
    publish({
      status: "unlocked",
      snapshot: snapshotAt(2, "personal"),
      activated: 2,
    });
    expect(counts).toEqual({ mounts: 1, unmounts: 0 });

    // A later change (another tab committed) is answered by the route's own
    // fallbacks, not by tearing the shell down.
    publish({ snapshot: snapshotAt(3, "personal") });
    expect(screen.getByText("consent screen")).toBeTruthy();
    expect(counts).toEqual({ mounts: 1, unmounts: 0 });

    publish({ status: "locked", snapshot: snapshotAt(4, null), activated: 4 });
    expect(screen.getByText("unlock screen stub")).toBeTruthy();
    expect(counts.unmounts).toBe(1);

    publish({ status: "unlocked" });
    expect(screen.queryByText("consent screen")).toBeNull();
    publish({ snapshot: snapshotAt(5, "personal"), activated: 5 });
    expect(counts).toEqual({ mounts: 2, unmounts: 1 });
  });

  it("has nothing to wait for when no plan has resolved", async () => {
    shellReadySeams.maxWaitMs = 20;
    env.snapshot = INITIAL_SNAPSHOT;
    env.status = "unlocked";
    renderConsent();
    await waitFor(() => {
      expect(screen.getByText("consent screen")).toBeTruthy();
    });
  });

  it("mounts anyway once the wait runs out, so a stalled module never blanks the vault", async () => {
    shellReadySeams.maxWaitMs = 20;
    renderConsent();
    // The vault's generation resolved, but its activation pass never ends.
    publish({ status: "unlocked", snapshot: snapshotAt(2, "personal") });
    expect(screen.queryByText("consent screen")).toBeNull();
    // The mount lands from a timer, outside act: the DOM can show the screen
    // a tick before its effect has run, so wait for both.
    await waitFor(() => {
      expect(screen.getByText("consent screen")).toBeTruthy();
      expect(counts).toEqual({ mounts: 1, unmounts: 0 });
    });
  });
});

function Where() {
  return <output aria-label="path">{useLocation().pathname}</output>;
}

describe("a path nothing answers", () => {
  afterEach(() => {
    cleanup();
    listeners.clear();
    Object.assign(planSettlingSeams, realSettling);
  });

  it("waits for the activation pass, then goes to the vault", async () => {
    // One module is still loading. `settings.core` has none to load, so it
    // is `approved-not-loaded` for good and must not hold the door.
    Object.assign(env, {
      status: "unlocked",
      activated: 1,
      snapshot: {
        ...INITIAL_SNAPSHOT,
        generation: 2,
        lifecycle: {
          "settings.core": "approved-not-loaded",
          "agents.access": "loading",
        },
        plan: overlapCast<unknown, EffectivePlan>({
          approvedCapabilities: ["settings.core", "agents.access"],
          approvedModules: ["agents.access/runtime"],
          capabilities: {},
        }),
      },
    });
    Object.assign(planSettlingSeams, {
      subscribeActivated: subscribe,
      activatedGeneration: () => env.activated,
      useComposition: () => useEnv(() => env.snapshot),
    });
    const at = () => screen.getByLabelText("path").textContent;
    render(
      <MemoryRouter initialEntries={["/no-such-page"]}>
        <App
          slots={{
            ...slots,
            useShellReady: () => true,
            useRouteContributions: () => [],
            VaultSection: () => <p>vault stub</p>,
            AppShell: ({ children }) => (
              <div>
                <Where />
                {children}
              </div>
            ),
          }}
        />
      </MemoryRouter>,
    );
    expect(at()).toBe("/no-such-page");
    publish({ activated: 2 });
    await waitFor(() => expect(at()).toBe("/vault"));
  });
});

it("holds a phone's gate until the vault opens, then releases without animation", () => {
  stubScreen({ narrow: true, coarse: true });
  unlockCeremonyStore.begin();
  const props = {
    paneRef: createRef<HTMLDivElement>(),
    cardRef: createRef<HTMLDivElement>(),
    notesRef: createRef<HTMLElement>(),
    ceremonyToken: 1,
  };
  try {
    const gate = render(<UnlockLockV5 {...props} vaultUnlocked={false} />);
    expect(unlockCeremonyStore.getSnapshot()).toBe(true);
    gate.rerender(<UnlockLockV5 {...props} vaultUnlocked />);
    expect(unlockCeremonyStore.getSnapshot()).toBe(false);
    expect(gate.container.querySelector(".vault-doors")).toBeNull();
  } finally {
    cleanup();
    unlockCeremonyStore.reset();
    vi.unstubAllGlobals();
  }
});
