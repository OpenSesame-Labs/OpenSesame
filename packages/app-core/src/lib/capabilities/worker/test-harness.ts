/** Fake worker registrations, messages, and composition plans for controller tests. */
import type {
  ConsentReceipt,
  DistributionContract,
  EffectivePlan,
  InstallationCapabilitySelection,
} from "@opensesame/capability-composition";
import { type JsonObject, overlapCast } from "@opensesame/os-domain";
import {
  registerWorkerForPlan,
  workerControllerSettled,
} from "../worker-controller.js";
import {
  FakeStore,
  FakeWorker,
  type InstallOutcome,
  env,
} from "./fake-worker.js";
import { workerControllerSeams } from "./seams.js";
import { resetWorkerController } from "./state.js";
import type {
  CompositionSnapshotForWorker,
  PageToWorkerMessage,
} from "./types.js";

export const BASE = "https://example.test/OpenSesame/";
export const CORE_URL = `${BASE}sw.js`;
export const PUSH_URL = `${BASE}sw-push.js`;

export const DISTRIBUTION: DistributionContract = {
  distributionId: "dist-1",
  mode: "selective",
  capabilityIds: [
    "vault.passwords",
    "connectors.external",
    "notifications.web-push",
  ],
  moduleIds: [
    "connectors.external/runtime",
    "notifications.web-push/runtime",
    "notifications.web-push/worker",
  ],
  workerVariants: [
    { id: "core-only", scriptPath: "sw.js", satisfies: [] },
    { id: "push", scriptPath: "sw-push.js", satisfies: ["push"] },
  ],
  basePath: "/OpenSesame/",
};

export const CORE_ONLY_DISTRIBUTION: DistributionContract = {
  ...DISTRIBUTION,
  workerVariants: [{ id: "core-only", scriptPath: "sw.js", satisfies: [] }],
};

export type PlanInput = Readonly<{
  requiredWorkerVariant?: string | null;
  approvedCapabilities?: readonly string[];
  approvedModules?: readonly string[];
  planDigest?: string;
}>;

export function plan(input: PlanInput = {}): EffectivePlan {
  return {
    identity: {
      instanceId: "inst",
      installationId: "install",
      vaultId: null,
      distributionId: "dist-1",
      policyRevision: "p1",
      selectionRevision: "s1",
      planDigest: input.planDigest ?? "sha256:plan1",
    },
    provenance: "personal-local",
    policyValid: true,
    capabilities: {},
    approvedCapabilities: input.approvedCapabilities ?? ["vault.passwords"],
    approvedModules: input.approvedModules ?? [],
    approvedOperations: [],
    approvedItemKinds: [],
    requiredWorkerVariant: input.requiredWorkerVariant ?? null,
    conflicts: [],
    consent: {
      addedRoots: [],
      removedRoots: [],
      changedExposure: [],
      addedDependencies: [],
      requiredNotAccepted: [],
    },
    network: { externalServices: "deny", allowedServiceOrigins: [] },
  };
}

export function selection(
  offlineCache: "shell-only" | "selected-only",
): InstallationCapabilitySelection {
  return {
    schemaVersion: 1,
    kind: "InstallationCapabilitySelection",
    instanceId: "inst",
    installationId: "install",
    basePolicyRevision: "p1",
    revision: "s1",
    acceptedRequired: [],
    selectedOptional: ["connectors.external"],
    chosenAlternatives: {},
    delivery: { prefetch: "none", offlineCache },
  };
}

export function receipt(
  capability: string,
  digest = "sha256:x",
): ConsentReceipt {
  const exposure = { [capability]: digest };
  return {
    schemaVersion: 1,
    instanceId: "inst",
    installationId: "install",
    policyRevision: "p1",
    selectionRevision: "s1",
    acceptedAt: "2026-09-22T00:00:00.000Z",
    roots: Object.keys(exposure),
    exposure,
    receiptDigest: "sha256:receipt",
  };
}

type Handler = (event: { data: JsonObject }) => void;

export class FakeContainer {
  readonly registered: {
    url: string;
    options: RegistrationOptions | undefined;
  }[] = [];
  readonly posted: PageToWorkerMessage[] = [];
  readonly unregistered: string[] = [];
  /** Push subscriptions the registration holds; `unsubscribe` records here. */
  readonly pushUnsubscribed: string[] = [];
  holdsPushSubscription = false;
  /** A script that is still installing (a replacement the page asked for). */
  installingScript: string | null = null;
  /** Make the next `register` reject, as a refused or offline script does. */
  registerFails = false;
  /** Whether a replacement takes the page (`controllerchange`) on register. */
  claimOnRegister = false;
  /** What a script registered over the scope does. */
  installOutcome: InstallOutcome = "activate";
  /**
   * How many registrations install and then sit `installed` for ever, as
   * Chrome leaves a replacement when another tab restarts the old worker as
   * it is being stopped. The next registration, under a new URL, activates.
   */
  wedges = 0;
  /**
   * From this registration on (1 is the first) `register` never answers, as a
   * script fetch that hangs does. `null`: every one answers.
   */
  hangRegisterFrom: number | null = null;
  /** The wedged worker, if one sits waiting. */
  waitingWorker: FakeWorker | null = null;
  /** The worker of the last `register`, for a test that makes it move on. */
  lastInstalling: FakeWorker | null = null;
  activeScript: string | null;
  hasController: boolean;
  private readonly handlers = new Map<string, Handler[]>();

  constructor(
    activeScript: string | null,
    hasController = activeScript !== null,
  ) {
    this.activeScript = activeScript;
    this.hasController = hasController;
  }

  get controller(): { postMessage: (m: PageToWorkerMessage) => void } | null {
    if (!this.hasController) return null;
    return { postMessage: (m) => this.posted.push(m) };
  }

  /** A new version of the running script that no `register` asked for. */
  releaseArrives(state: "installing" | "installed"): FakeWorker {
    const worker = new FakeWorker(this.activeScript ?? CORE_URL, state);
    this.lastInstalling = worker;
    if (state === "installed") this.waitingWorker = worker;
    else this.installingScript = worker.scriptURL;
    this.emit("updatefound");
    return worker;
  }

  /** The browser finishing the install the last `register` started. */
  finishInstall(outcome: "activate" | "redundant"): void {
    const worker = this.lastInstalling;
    if (!worker) return;
    this.installingScript = null;
    if (outcome === "activate") {
      this.activeScript = worker.scriptURL;
      worker.set("activated");
      if (this.claimOnRegister) this.emit("controllerchange");
    } else worker.set("redundant");
  }

  private view() {
    const script = this.activeScript;
    return {
      active: script ? new FakeWorker(script, "activated") : null,
      installing: this.installingScript
        ? (this.lastInstalling ?? new FakeWorker(this.installingScript))
        : null,
      waiting: this.waitingWorker,
      addEventListener: this.addEventListener.bind(this),
      pushManager: {
        getSubscription: async () =>
          this.holdsPushSubscription
            ? {
                unsubscribe: async () => {
                  this.pushUnsubscribed.push(script ?? "");
                  this.holdsPushSubscription = false;
                  return true;
                },
              }
            : null,
      },
      unregister: async () => {
        this.unregistered.push(script ?? "");
        this.activeScript = null;
        return true;
      },
    };
  }

  async register(url: string, options?: RegistrationOptions) {
    this.registered.push({ url, options });
    if (this.registerFails) throw new TypeError("script fetch failed");
    if (
      this.hangRegisterFrom !== null &&
      this.registered.length >= this.hangRegisterFrom
    )
      return new Promise<never>(() => undefined);
    const worker = new FakeWorker(url);
    this.lastInstalling = worker;
    if (this.wedges > 0) {
      this.wedges -= 1;
      this.waitingWorker?.set("redundant");
      worker.state = "installed";
      this.waitingWorker = worker;
      return { ...this.view(), installing: null };
    }
    if (this.waitingWorker) {
      // A new version replaces the one waiting.
      this.waitingWorker.set("redundant");
      this.waitingWorker = null;
    }
    if (this.installOutcome === "activate") {
      this.activeScript = url;
      worker.state = "activated";
      this.installingScript = null;
      if (this.claimOnRegister) this.emit("controllerchange");
    } else if (this.installOutcome === "redundant") {
      worker.state = "redundant";
      this.installingScript = null;
    } else this.installingScript = url;
    const registration = this.view();
    // Returned as installing only so the caller can watch it fail.
    const watched = this.installOutcome !== "activate";
    return {
      ...registration,
      active: this.activeScript
        ? this.activeScript === url
          ? worker
          : new FakeWorker(this.activeScript, "activated")
        : null,
      installing: watched ? worker : null,
    };
  }

  async getRegistration() {
    if (!this.activeScript && !this.installingScript) return undefined;
    return this.view();
  }

  addEventListener(
    type: string,
    handler: Handler,
    options?: { once?: boolean },
  ): void {
    const list = this.handlers.get(type) ?? [];
    const wrapped: Handler = options?.once
      ? (event) => {
          this.handlers.set(
            type,
            (this.handlers.get(type) ?? []).filter((h) => h !== wrapped),
          );
          handler(event);
        }
      : handler;
    list.push(wrapped);
    this.handlers.set(type, list);
  }

  emit(type: string, data?: JsonObject): void {
    for (const handler of [...(this.handlers.get(type) ?? [])])
      handler({ data: data ?? {} });
  }

  asContainer(): ServiceWorkerContainer {
    // SAFETY: the controller reads controller, register, getRegistration and
    // addEventListener; the fake implements those and nothing else is reached.
    return overlapCast(this);
  }
}

const original = { ...workerControllerSeams };

/** Fresh controller state and fresh seams; call from `beforeEach`. */
export function installSeams(): void {
  resetWorkerController();
  env.reloads = 0;
  env.timers = [];
  workerControllerSeams.later = (run, ms) => {
    const timer = { run, ms, live: true };
    env.timers.push(timer);
    return () => {
      timer.live = false;
    };
  };
  workerControllerSeams.baseUrl = () => BASE;
  workerControllerSeams.reload = () => {
    env.reloads += 1;
  };
}

/** Put the real seams back; call from `afterEach`. */
export function restoreSeams(): void {
  Object.assign(workerControllerSeams, original);
}

/** Point the controller at a fake container and start it on a store. */
export function arm(
  container: FakeContainer | null,
  store: FakeStore,
  distribution = DISTRIBUTION,
  offlineReady?: Promise<void>,
) {
  workerControllerSeams.serviceWorkerContainer = () =>
    container?.asContainer() ?? null;
  const options = offlineReady
    ? { distribution, offlineReady }
    : { distribution };
  const stop = registerWorkerForPlan(store, options);
  return { stop, settled: workerControllerSettled };
}

export { FakeStore, env };

type BootOptions = Partial<
  Pick<
    FakeContainer,
    | "installingScript"
    | "registerFails"
    | "installOutcome"
    | "holdsPushSubscription"
    | "wedges"
    | "hangRegisterFrom"
  >
> & { distribution?: DistributionContract; offlineReady?: Promise<void> };

/** Configure a new browser and store before registration can start. */
export function bootWorker(
  current: CompositionSnapshotForWorker,
  activeScript: string | null = null,
  { distribution, offlineReady, ...initial }: BootOptions = {},
) {
  const container = Object.assign(new FakeContainer(activeScript), initial);
  const store = new FakeStore(current);
  return {
    container,
    store,
    ...arm(container, store, distribution, offlineReady),
  };
}

export const approvedPush = (
  offline: "shell-only" | "selected-only" = "shell-only",
  planDigest = "sha256:plan1",
) => ({
  plan: plan({
    requiredWorkerVariant: "push",
    approvedCapabilities: ["notifications.web-push"],
    approvedModules: ["notifications.web-push/worker"],
    planDigest,
  }),
  selection: selection(offline),
  receipt: receipt("notifications.web-push"),
});

export const bootPush = (options: BootOptions = {}, activeScript = CORE_URL) =>
  bootWorker(approvedPush(), activeScript, options);
