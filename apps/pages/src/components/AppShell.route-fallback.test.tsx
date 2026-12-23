/** @vitest-environment jsdom */
/**
 * The shell's return to the vault (SURFACE-09) is for one case: a capability
 * removed while its section is on screen, so the path the person is on stops
 * matching a rail section *without the person going anywhere*. Following a
 * link from a section to a route that is not a rail section — `/device`, an
 * always-on ceremony — is a navigation, not a removal, and the shell must
 * leave it alone; it used to bounce every such navigation back to `/vault`.
 */
import {
  type CompositionSnapshot,
  INITIAL_SNAPSHOT,
} from "@opensesame/app-core/lib/capabilities/store-types.js";
import { overlapCast } from "@opensesame/os-domain";
import { act, render } from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { MemoryRouter, useLocation, useNavigate } from "react-router";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { planSettlingSeams } from "../bindings/capabilities.js";
import { AppShell } from "./AppShell.js";
import { resetShellRender, seedVault } from "./app-shell.test-harness.js";
import { registerLegacyShell } from "./legacy-sections.test-support.js";

type Seen = { path: string; go: (to: string) => void };

const seen: Seen = {
  path: "",
  go: () => undefined,
};

function Probe() {
  const location = useLocation();
  const navigate = useNavigate();
  seen.path = location.pathname;
  seen.go = navigate;
  return null;
}

function show(route: string) {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <AppShell>
        <Probe />
      </AppShell>
    </MemoryRouter>,
  );
}

const realSeams = { ...planSettlingSeams };
const listeners = new Set<() => void>();
const pass = { activated: 1 };
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** A plan change whose activation pass is running until `finishPass`. */
function startPass() {
  const id = "agents.access";
  const snapshot: CompositionSnapshot = {
    ...INITIAL_SNAPSHOT,
    generation: 2,
    lifecycle: { [id]: "loading" },
    plan: overlapCast({
      approvedCapabilities: [id],
      approvedModules: [`${id}/runtime`],
      capabilities: {},
    }),
  };
  Object.assign(planSettlingSeams, {
    subscribeActivated: subscribe,
    activatedGeneration: () => pass.activated,
    useComposition: () => useSyncExternalStore(subscribe, () => snapshot),
  });
}

function finishPass() {
  act(() => {
    pass.activated = 2;
    for (const listener of [...listeners]) listener();
  });
}

function dropSections() {
  act(() => {
    revoke?.();
    revoke = null;
  });
}

let revoke: (() => void) | null = null;
beforeEach(() => {
  pass.activated = 1;
  seedVault();
  revoke = registerLegacyShell();
});
afterEach(() => {
  revoke?.();
  revoke = null;
  resetShellRender();
  Object.assign(planSettlingSeams, realSeams);
  listeners.clear();
});

describe("the shell's denied-route fallback", () => {
  it("lets a navigation from a section to a non-section route stand", () => {
    show("/settings");
    act(() => seen.go("/device"));
    expect(seen.path).toBe("/device");
    act(() => seen.go("/vault"));
    act(() => seen.go("/claim"));
    expect(seen.path).toBe("/claim");
  });

  it("still returns to the vault when the section on screen is removed", () => {
    show("/access");
    expect(seen.path).toBe("/access");
    dropSections();
    expect(seen.path).toBe("/vault");
  });

  it("stays put while a plan change registers the same section again", () => {
    startPass();
    show("/access");
    dropSections();
    expect(seen.path).toBe("/access");
    act(() => {
      revoke = registerLegacyShell();
    });
    finishPass();
    expect(seen.path).toBe("/access");
  });

  it("returns to the vault when the plan change did not bring it back", () => {
    startPass();
    show("/access");
    dropSections();
    expect(seen.path).toBe("/access");
    finishPass();
    expect(seen.path).toBe("/vault");
  });
});
