import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { subscribeNativeNetwork } from "../network-transport.js";
import {
  CORE_ONLY_DISTRIBUTION,
  CORE_URL,
  FakeStore,
  PUSH_URL,
  arm,
  bootWorker,
  env,
  installSeams,
  plan,
  receipt,
  restoreSeams,
  selection,
} from "./worker/test-harness.js";
import {
  WORKER_GRAPH_UNAVAILABLE,
  transitionWorker,
  workerStatus,
} from "./worker-controller.js";

beforeEach(installSeams);
afterEach(restoreSeams);

const unselected = (current: ReturnType<typeof plan> | null = plan()) => ({
  plan: current,
  selection: null,
  receipt: null,
});

describe("variant selection (PWA-02)", () => {
  it("registers the core-only script once, classic and never via cache, for a null variant", async () => {
    const observed = vi.fn();
    const stop = subscribeNativeNetwork(observed);
    const { container, store, settled } = bootWorker(unselected());
    try {
      await settled();
      expect(observed).toHaveBeenCalledExactlyOnceWith("registerServiceWorker");
    } finally {
      stop();
    }
    expect(container.registered).toEqual([
      {
        url: CORE_URL,
        options: {
          type: "classic",
          updateViaCache: "none",
          scope: "https://example.test/OpenSesame/",
        },
      },
    ]);
    store.set(unselected(plan({ planDigest: "sha256:plan2" })));
    await settled();
    expect(container.registered).toHaveLength(1);
    expect(workerStatus().variant).toBe("core-only");
    expect(workerStatus().requiredVariant).toBe("core-only");
  });

  it("does nothing without a service worker container", async () => {
    const store = new FakeStore(unselected());
    const { settled } = arm(null, store);
    await settled();
    expect(workerStatus().supported).toBe(false);
  });

  it("registers once on a fresh origin", async () => {
    const { container, store, settled } = bootWorker(unselected());
    await settled();
    expect(container.registered.map((r) => r.url)).toEqual([CORE_URL]);
    expect(workerStatus().variant).toBe("core-only");
    store.set(unselected(plan({ planDigest: "sha256:next" })));
    await settled();
    expect(container.registered).toHaveLength(1);
  });

  it("keeps an existing registration on a origin", async () => {
    const { container, settled } = bootWorker(unselected(), CORE_URL);
    await settled();
    expect(container.registered).toEqual([]);
    expect(container.unregistered).toEqual([]);
    expect(workerStatus().variant).toBe("core-only");
  });

  it("waits for a plan before deciding anything", async () => {
    const { container, store, settled } = bootWorker(unselected(null));
    await settled();
    expect(container.registered).toEqual([]);
    store.set(unselected());
    await settled();
    expect(container.registered.map((r) => r.url)).toEqual([CORE_URL]);
  });
});

describe("push variant gating (PWA-03)", () => {
  const pushPlan = plan({
    requiredWorkerVariant: "push",
    approvedCapabilities: ["notifications.web-push", "vault.passwords"],
    approvedModules: [
      "notifications.web-push/runtime",
      "notifications.web-push/worker",
    ],
  });

  it("does not register the push worker without a persisted selection and receipt", async () => {
    const { container, store, settled } = bootWorker(unselected(pushPlan));
    await settled();
    expect(container.registered).toEqual([]);
    store.set({
      plan: pushPlan,
      selection: selection("shell-only"),
      receipt: receipt("vault.passwords", "d"),
    });
    await settled();
    expect(container.registered).toEqual([]);
  });

  const accepted = () => ({
    plan: pushPlan,
    selection: selection("shell-only"),
    receipt: receipt("notifications.web-push"),
  });

  it("registers it once the capability is approved and in the receipt", async () => {
    const { container, settled } = bootWorker(accepted());
    await settled();
    expect(container.registered.map((r) => r.url)).toEqual([PUSH_URL]);
    expect(workerStatus().variant).toBe("push");
  });

  it("publishes WORKER_GRAPH_UNAVAILABLE when the distribution lacks the variant", async () => {
    const { container, settled } = bootWorker(accepted(), null, {
      distribution: CORE_ONLY_DISTRIBUTION,
    });
    await settled();
    expect(container.registered).toEqual([]);
    expect(workerStatus().diagnostics).toContain(WORKER_GRAPH_UNAVAILABLE);
    expect(workerStatus().requiredVariant).toBe("push");
  });
});

describe("transitions (PWA-02, PWA-06)", () => {
  const pushPlan = plan({
    requiredWorkerVariant: "push",
    approvedCapabilities: ["notifications.web-push"],
  });

  it.each([
    [
      "replaces the registered script in place once the variant is eligible (approval is the consent)",
      "notifications.web-push",
      "push",
    ],
    [
      "never replaces a worker for a variant the installation has not accepted",
      "vault.passwords",
      null,
    ],
  ] as const)("%s", async (_, capability, expected) => {
    const { container, settled } = bootWorker(
      {
        plan: pushPlan,
        selection: selection("selected-only"),
        receipt: receipt(capability),
      },
      CORE_URL,
    );
    await settled();
    if (expected)
      expect(container.registered.map((r) => r.url)).toEqual([PUSH_URL]);
    else expect(container.registered).toEqual([]);
    expect(container.unregistered).toEqual([]);
    expect(workerStatus().transition).toBe(null);
    expect(workerStatus().variant).toBe(expected);
  });

  it("transitionWorker has nothing to do when no change is pending", async () => {
    const { container, settled } = bootWorker(unselected(), CORE_URL);
    await settled();
    await expect(transitionWorker()).resolves.toBe(false);
    expect(container.registered).toEqual([]);
  });

  it("reloads once on controllerchange, as the page always did", async () => {
    const { container, settled } = bootWorker(unselected());
    await settled();
    container.emit("controllerchange");
    container.emit("controllerchange");
    expect(env.reloads).toBe(1);
  });
});
