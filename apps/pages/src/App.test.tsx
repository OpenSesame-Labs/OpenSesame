import {
  approvedPlan,
  readySnapshot,
} from "@opensesame/app-core/lib/capabilities/__tests__/plan-fixtures.js";
import { activatedGeneration } from "@opensesame/app-core/lib/capabilities/change.js";
import type {
  RouteContribution,
  ShellWrapperContribution,
  UnlockEffectContribution,
} from "@opensesame/app-core/lib/capabilities/runtime-contract.js";
import type { CompositionSnapshot } from "@opensesame/app-core/lib/capabilities/store-types.js";
import { capabilityPorts } from "@opensesame/app-core/lib/configuration/capabilities-ports.js";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Outlet } from "react-router";
/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App, type AppSlots } from "./App.js";

type AppFixtureState = {
  hasAuthResponse: boolean;
  vaultStatus: string;
  routes: RouteContribution[];
  effects: UnlockEffectContribution[];
  wrappers: ShellWrapperContribution[];
  recovered: number;
};

const env: AppFixtureState = {
  hasAuthResponse: false,
  vaultStatus: "locked",
  routes: [],
  effects: [],
  wrappers: [],
  recovered: 0,
};

const testSlots: Partial<AppSlots> = {
  hasAuthResponse: () => env.hasAuthResponse,
  useVault: () => ({ status: env.vaultStatus, tomb: "personal", guest: false }),
  useTheme: () => {},
  useSessionGuards: () => {},
  useRouteContributions: () => env.routes,
  useUnlockEffects: () => env.effects,
  useShellWrappers: () => env.wrappers,
  useShellReady: () => true,
  recoverPendingFederatedLink: () => {
    env.recovered += 1;
  },
  AppShell: ({ children }) => <div data-testid="app-shell">{children}</div>,
  FederationReturn: () => <p>federation return stub</p>,
  UnlockScreen: () => <p>unlock screen stub</p>,
  SettingsSection: () => <p>settings section</p>,
  VaultSection: () => (
    <div>
      vault section
      <Outlet />
    </div>
  ),
  VaultWelcome: () => <p>vault welcome</p>,
  HealthPanel: () => <p>health panel</p>,
  ItemDetail: () => <p>item detail</p>,
  ItemEditor: ({ mode }) => <p>item editor {mode}</p>,
};

function renderApp(route: string) {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <App slots={testSlots} />
    </MemoryRouter>,
  );
}

const connectionsRoute: RouteContribution = {
  id: "connectors.external/section",
  path: "/connections/:providerId?/:connectionId?",
  element: () => <p>connections section</p>,
  framed: true,
  order: 20,
};

const brokerRoute: RouteContribution = {
  id: "access.authority/broker",
  path: "/broker/authorize",
  element: () => <p>broker authorize stub</p>,
  framed: false,
  order: 90,
  gate: "any",
};

// Every describe owns the real AppRoot effects, including the keyboard cases below.
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("App", () => {
  beforeEach(() => {
    env.hasAuthResponse = false;
    env.vaultStatus = "locked";
    env.routes = [];
    env.effects = [];
    env.recovered = 0;
    env.wrappers = [];
  });

  it("finishes federation sign-in before anything else", () => {
    env.hasAuthResponse = true;
    env.routes = [brokerRoute];
    renderApp("/broker/authorize?code=abc&state=xyz");
    expect(screen.getByText("federation return stub")).toBeTruthy();
    expect(screen.queryByTestId("app-shell")).toBeNull();
  });

  it("gates the whole app behind the unlock screen", () => {
    renderApp("/vault");
    expect(screen.getByText("unlock screen stub")).toBeTruthy();
    expect(screen.queryByTestId("app-shell")).toBeNull();
  });

  it("serves a contributed `gate: any` route without unlocking, and nothing else", () => {
    env.routes = [brokerRoute, connectionsRoute];
    renderApp("/broker/authorize?client_id=x");
    expect(screen.getByText("broker authorize stub")).toBeTruthy();
    expect(screen.queryByTestId("app-shell")).toBeNull();
    cleanup();
    renderApp("/connections");
    expect(screen.getByText("unlock screen stub")).toBeTruthy();
  });

  it("opens a framed ceremony route on its own page when locked, and in the shell when unlocked", () => {
    const ceremony: RouteContribution = {
      id: "claim",
      path: "/claim",
      element: () => <p>claim ceremony stub</p>,
      framed: true,
      order: 46,
      gate: "any",
    };
    env.routes = [ceremony];
    renderApp("/claim");
    expect(screen.getByText("claim ceremony stub")).toBeTruthy();
    expect(screen.queryByText("unlock screen stub")).toBeNull();
    expect(screen.queryByTestId("app-shell")).toBeNull();
    expect(screen.getByRole("main")).toBeTruthy();
    cleanup();
    // The front door stays in front of every other path (ADR 0090).
    renderApp("/vault");
    expect(screen.getByText("unlock screen stub")).toBeTruthy();
    cleanup();
    env.vaultStatus = "unlocked";
    renderApp("/claim");
    expect(screen.getByText("claim ceremony stub")).toBeTruthy();
    expect(screen.getByTestId("app-shell")).toBeTruthy();
  });

  it("withholds an optional popup route the plan did not contribute", () => {
    renderApp("/broker/authorize?client_id=x");
    expect(screen.getByText("unlock screen stub")).toBeTruthy();
  });

  it("redirects the root to the vault once unlocked", () => {
    env.vaultStatus = "unlocked";
    renderApp("/");
    expect(screen.getByText("vault section")).toBeTruthy();
    expect(screen.getByText("vault welcome")).toBeTruthy();
  });

  it("renders vault sub-routes inside the vault section", () => {
    env.vaultStatus = "unlocked";
    const { unmount } = renderApp("/vault/health");
    expect(screen.getByText("health panel")).toBeTruthy();
    unmount();

    for (const path of ["/vault/new", "/vault/new/login"]) {
      const second = renderApp(path);
      expect(screen.getByText("item editor new")).toBeTruthy();
      second.unmount();
    }

    const third = renderApp("/vault/item_1/edit");
    expect(screen.getByText("item editor edit")).toBeTruthy();
    third.unmount();

    renderApp("/vault/item_1");
    expect(screen.getByText("item detail")).toBeTruthy();
  });

  it("frames Settings and every framed contributed route inside the shell", () => {
    env.vaultStatus = "unlocked";
    env.routes = [connectionsRoute];
    const cases: Array<[string, string]> = [
      ["/connections", "connections section"],
      ["/connections/github/conn_1", "connections section"],
      ["/settings", "settings section"],
      ["/settings/", "settings section"],
      ["/settings/connections", "settings section"],
    ];
    for (const [route, marker] of cases) {
      const { unmount } = renderApp(route);
      expect(screen.getByText(marker)).toBeTruthy();
      expect(screen.getByTestId("app-shell")).toBeTruthy();
      expect(screen.getByRole("main")).toBeTruthy();
      unmount();
    }
  });

  it("answers a known optional section the plan lacks with the unavailable route", () => {
    env.vaultStatus = "unlocked";
    for (const route of [
      "/access",
      "/identity",
      "/connections/github",
      "/wallet",
      "/activity",
      "/live",
    ]) {
      const { unmount } = renderApp(route);
      expect(screen.getByText("This page is off.")).toBeTruthy();
      expect(
        screen.getByRole("link", { name: "Back to your vault" }),
      ).toBeTruthy();
      expect(screen.queryByText("vault welcome")).toBeNull();
      unmount();
    }
  });

  it("never calls a page off when it is on and failed, or is still loading", () => {
    env.vaultStatus = "unlocked";
    const base = capabilityPorts.compositionStore.getSnapshot();
    const read = vi.spyOn(capabilityPorts.compositionStore, "getSnapshot");
    const show = (
      lifecycle: CompositionSnapshot["lifecycle"],
      generation: number,
      route = "/connections",
    ) => {
      const plan = approvedPlan(["connectors.external"]);
      read.mockReturnValue({
        ...base,
        ...readySnapshot(plan, generation),
        lifecycle,
      });
      return renderApp(route);
    };
    const done = activatedGeneration();
    const failed = { "connectors.external": "approved-not-loaded" } as const;

    const pending = show(failed, done + 1);
    expect(screen.queryByText(/This page/)).toBeNull();
    expect(screen.queryByText("vault welcome")).toBeNull();
    pending.unmount();

    const broken = show(failed, done);
    expect(screen.getByText("This page didn’t load.")).toBeTruthy();
    expect(screen.queryByText("This page is off.")).toBeNull();
    broken.unmount();

    // The section works; it just has no such page.
    show({ "connectors.external": "active" }, done, "/connections/a/b/c");
    expect(screen.getByText("vault welcome")).toBeTruthy();
  });

  it("nests contributed shell wrappers around the shell, outermost first", () => {
    // A capability that needs a provider and its one control around the
    // whole body — guided help's Support tree, the WebMCP registrar — has
    // nowhere else to put it, and a build that approved none renders the
    // shell with no wrapper component at all.
    const wrap = (id: string): ShellWrapperContribution => ({
      id,
      order: id === "outer" ? 10 : 20,
      Wrapper: ({ children }) => <div data-testid={id}>{children}</div>,
    });
    env.vaultStatus = "unlocked";
    env.wrappers = [wrap("inner"), wrap("outer")];

    render(
      <MemoryRouter initialEntries={["/vault"]}>
        <App slots={testSlots} />
      </MemoryRouter>,
    );

    const outer = screen.getByTestId("outer");
    const inner = screen.getByTestId("inner");
    expect(outer.contains(inner)).toBe(true);
    expect(inner.contains(screen.getByTestId("app-shell"))).toBe(true);
  });

  it("renders the shell alone when no capability contributed a wrapper", () => {
    env.vaultStatus = "unlocked";

    render(
      <MemoryRouter initialEntries={["/vault"]}>
        <App slots={testSlots} />
      </MemoryRouter>,
    );

    expect(screen.getByTestId("app-shell")).toBeTruthy();
    expect(screen.queryByTestId("outer")).toBeNull();
  });

  it("redirects unknown routes to the vault", () => {
    env.vaultStatus = "unlocked";
    for (const route of [
      "/definitely-not-a-route",
      "/authority",
      "/authentication",
    ]) {
      const { unmount } = renderApp(route);
      expect(screen.getByText("vault welcome")).toBeTruthy();
      unmount();
    }
  });

  it("runs contributed unlock effects and the core federated-link recovery once unlocked", async () => {
    env.vaultStatus = "unlocked";
    const seen: Array<{ tomb: string; guest: boolean }> = [];
    env.effects = [
      {
        id: "connectors.external/seal-directory",
        run: async ({ tomb, guest }) => {
          seen.push({ tomb, guest });
        },
      },
    ];
    renderApp("/vault");
    await Promise.resolve();
    expect(seen).toEqual([{ tomb: "personal", guest: false }]);
    expect(env.recovered).toBe(1);
  });

  it("runs nothing after unlock while locked", () => {
    env.effects = [
      {
        id: "x",
        run: async () => {
          throw new Error("must not run");
        },
      },
    ];
    renderApp("/vault");
    expect(env.recovered).toBe(0);
  });
});

describe("App — where the keyboard lands", () => {
  it("lands a framed section on its content so Tab starts inside it", () => {
    env.vaultStatus = "unlocked";
    renderApp("/settings");
    expect(screen.getByText("settings section")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("main"));
  });

  it("disconnects the actual app-root form observer when its owner unmounts", () => {
    env.vaultStatus = "unlocked";
    const observe = vi.spyOn(MutationObserver.prototype, "observe");
    const disconnect = vi.spyOn(MutationObserver.prototype, "disconnect");
    const ui = renderApp("/settings");
    const index = observe.mock.calls.findIndex(
      ([node, options]) =>
        node === document.documentElement &&
        options?.childList &&
        options.subtree,
    );
    expect(index).toBeGreaterThanOrEqual(0);
    const observer = observe.mock.contexts[index];
    ui.unmount();
    expect(disconnect.mock.contexts).toContain(observer);
  });
});
