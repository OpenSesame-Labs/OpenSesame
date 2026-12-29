import { deviceIdentityFetch } from "@opensesame/app-core/lib/device-identity-host.js";
import { identityServes } from "@opensesame/app-core/lib/identity-plane.js";
import { subscribeLocalIamChanges } from "@opensesame/app-core/lib/local-iam-events.js";
import { emitVaultLock } from "@opensesame/app-core/lib/vault/lock-events.js";
/** @vitest-environment jsdom */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  enabledIdentityViews,
  resetIdentityViewsForTests,
} from "../../sections/identity/identity-views.js";
import {
  type ImportSideEffects,
  NO_SIDE_EFFECTS,
  expectLifecycle,
  importUnderSpies,
  runtimeOf,
} from "../runtime-test-kit.js";
import { createTestContext } from "../test-context.js";
import type * as Runtime from "./runtime.js";

let runtime: typeof Runtime;

const KINDS = [
  "command-path",
  "keymap-jump",
  "route",
  "section",
  "tutorial-goal",
  "tutorial-route",
  "tutorial-target",
  "unlock-effect",
];

describe("identity.local-iam runtime", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    resetIdentityViewsForTests();
  });

  let effects: ImportSideEffects;
  let resets: number;
  beforeAll(async () => {
    const changes = vi.fn();
    const off = subscribeLocalIamChanges(changes);
    try {
      ({ module: runtime, effects } = await importUnderSpies(
        () => import("./runtime.js"),
      ));
      // Immediately after import the lock bus should have no reset listener.
      emitVaultLock();
      resets = changes.mock.calls.length;
    } finally {
      off();
    }
  });

  it("imports with no fetch, timer, DOM, storage or lock-bus side effect", () => {
    expect(effects).toEqual(NO_SIDE_EFFECTS);
    expect(resets).toBe(0);
    expect(runtime.capabilityRuntime.capability).toBe("identity.local-iam");
  });

  it("registers the Identity contributions and disposes them (LOAD-09)", async () => {
    const { targets, goals, routes } = runtime.TUTORIAL;
    await expectLifecycle(runtimeOf(runtime), {
      capability: "identity.local-iam",
      kinds: KINDS,
      // 1 section + 2 routes + 1 section command + 2 tab commands + 1 jump
      // + 1 unlock effect + tutorial descriptors
      count:
        1 + 2 + 1 + 3 + 1 + 1 + targets.length + goals.length + routes.length,
    });
  });

  it("names the section (g i, user, order 40) and both routes exactly", async () => {
    const t = createTestContext();
    const handle = await runtime.capabilityRuntime.activate(t.ctx);
    expect(
      t.entries("section").map((s) => [s.id, s.to, s.jump, s.icon, s.order]),
    ).toEqual([["identity", "/identity", "i", "user", 40]]);
    expect(t.entries("route").map((r) => [r.id, r.path, r.framed])).toEqual([
      ["identity", "/identity", true],
      ["identity-authorize", "/identity/authorize", true],
    ]);
    // The section, plus the Identity tabs this capability draws. The rest
    // belong to the capabilities that draw them.
    expect(t.entries("command-path")).toEqual([
      { path: "/identity", label: "Identity" },
      { path: "/identity/authorize?cli=1", label: "Pair CLI" },
      { path: "/identity?view=devices", label: "Identity · Devices" },
      {
        path: "/identity?view=service-accounts",
        label: "Identity · Applications",
      },
    ]);
    expect(t.entries("keymap-jump")).toEqual([{ key: "i", path: "/identity" }]);
    expect(t.entries("tutorial-target").map((d) => d.id)).toEqual([
      "nav.identity",
      "identity.devices",
      "identity.service-accounts",
    ]);
    // The whole identity partition of the route registry: the two Identity
    // screens plus `/federation`, whose return screen is core sign-in but
    // whose authored descriptor lives in `identity-catalog.ts`.
    expect(t.entries("tutorial-route").map((d) => d.id)).toEqual([
      "/federation",
      "/identity/authorize",
      "/identity",
    ]);
    await handle.dispose();
  });

  it("puts Devices and Applications on the page, and takes them back on dispose", async () => {
    // Devices is here without the Identity API directory: its list is the
    // browsers that unlocked this vault, and a household that runs only
    // browser-local IAM could not see them until this capability drew it.
    expect(enabledIdentityViews()).toEqual([]);
    const t = createTestContext();
    const handle = await runtime.capabilityRuntime.activate(t.ctx);
    expect(enabledIdentityViews()).toEqual(["devices", "service-accounts"]);
    await handle.dispose();
    expect(enabledIdentityViews()).toEqual([]);
  });

  it("contributes its device Identity routes only while active (ADR 0160)", async () => {
    // Imported under spies above, so nothing registered at load: the device
    // plane serves no directory, audit trail or request inbox until this is on.
    expect(identityServes("directory")).toBe(false);
    expect(identityServes("audit")).toBe(false);
    expect(identityServes("requests")).toBe(false);
    expect((await deviceIdentityFetch("/v1/audit/events")).status).toBe(501);

    const t = createTestContext();
    const handle = await runtime.capabilityRuntime.activate(t.ctx);
    expect(identityServes("directory")).toBe(true);
    expect(identityServes("audit")).toBe(true);
    expect(identityServes("requests")).toBe(true);
    // What needs a server stays unserved however the capability is on.
    expect(identityServes("mfa-codes")).toBe(false);
    expect(identityServes("notifications")).toBe(false);
    // Served, and answered to a session only (ADR 0162): no bearer, no trail.
    expect((await deviceIdentityFetch("/v1/audit/events")).status).toBe(401);

    await handle.dispose();
    expect(identityServes("directory")).toBe(false);
    expect((await deviceIdentityFetch("/v1/audit/events")).status).toBe(501);
  });

  it("binds the lock resets only while active (no top-level onVaultLock)", async () => {
    // `resetLocalSessions` notifies the local IAM change bus; that is the
    // observable of the lock reset having run.
    const changes = vi.fn();
    const off = subscribeLocalIamChanges(changes);
    emitVaultLock();
    expect(changes).not.toHaveBeenCalled();

    const t = createTestContext();
    const handle = await runtime.capabilityRuntime.activate(t.ctx);
    emitVaultLock();
    expect(changes).toHaveBeenCalledTimes(1);

    // Disposal resets once more and unbinds: a later lock reaches nothing.
    await handle.dispose();
    expect(changes).toHaveBeenCalledTimes(2);
    emitVaultLock();
    expect(changes).toHaveBeenCalledTimes(2);
    off();
  });

  it("writes any receipt still waiting when the vault is opened, with Access in the plan or not", async () => {
    const t = createTestContext();
    const handle = await runtime.capabilityRuntime.activate(t.ctx);
    const [effect] = t.entries("unlock-effect");
    expect(effect?.id).toBe("receipts-flush");
    await expect(
      effect?.run({
        tomb: "no-such-tomb",
        guest: false,
        signal: new AbortController().signal,
      }),
    ).resolves.toBeUndefined();
    await handle.dispose();
  });
});
