/**
 * Per-realm browser transport. Install at startup before SDKs capture fetch.
 * Middleware is trusted application code, never loaded from deployment JSON.
 * Capability, destination and credential decisions stay with each caller.
 */
import type { DirectSocketsHost } from "./direct-sockets.js";

export type HttpTransport = typeof globalThis.fetch;
export type HttpMiddleware = (next: HttpTransport) => HttpTransport;
export type NetworkSample = Readonly<{
  durationMs: number;
  status: number | null;
  outcome: "response" | "aborted" | "failed";
}>;

type Observer = (sample: NetworkSample) => void;
const observers = new Set<Observer>();

/** Realm-local instrumentation only. No retained request history or exports. */
export function subscribeNetwork(observer: Observer): () => void {
  observers.add(observer);
  return () => {
    observers.delete(observer);
  };
}

export const observeNetwork: HttpMiddleware = (next) => {
  const observed = monitor((sample) => {
    for (const listener of observers) {
      try {
        listener(sample);
      } catch {
        // A failed subscriber must not silence the others.
      }
    }
  })(next);
  return (input, init) =>
    observers.size ? observed(input, init) : next(input, init);
};

type Constructors = DirectSocketsHost &
  Partial<
    Pick<
      typeof globalThis,
      | "Worker"
      | "SharedWorker"
      | "WebSocket"
      | "EventSource"
      | "XMLHttpRequest"
      | "RTCPeerConnection"
      | "WebTransport"
    >
  >;
type Platform = Constructors & {
  fetch: HttpTransport;
  navigator?: Partial<Pick<Navigator, "sendBeacon">>;
  open?: Window["open"];
};

const nativeApis = [
  "WebSocket",
  "EventSource",
  "XMLHttpRequest",
  "RTCPeerConnection",
  "WebTransport",
  "Worker",
  "SharedWorker",
  "TCPSocket",
  "TCPServerSocket",
  "UDPSocket",
] as const satisfies readonly (keyof Constructors)[];

export type NativeOperation =
  | (typeof nativeApis)[number]
  | "sendBeacon"
  | "open"
  | "registerServiceWorker"
  | "updateServiceWorker";
type NativeObserver = (operation: NativeOperation) => void;
const nativeObservers = new Set<NativeObserver>();

/** Counts API invocations only. No arguments, payloads or handles are exposed. */
export function subscribeNativeNetwork(observer: NativeObserver): () => void {
  nativeObservers.add(observer);
  return () => {
    nativeObservers.delete(observer);
  };
}

export function observeNative(operation: NativeOperation): void {
  for (const observer of nativeObservers) {
    try {
      observer(operation);
    } catch {
      /* Diagnostics must not affect delivery. */
    }
  }
}

type WorkerOperations = {
  registerServiceWorker: (
    container: ServiceWorkerContainer,
    url: string,
    options: RegistrationOptions,
  ) => Promise<ServiceWorkerRegistration>;
  updateServiceWorker: (
    registration: ServiceWorkerRegistration,
  ) => Promise<void>;
};

export type NetworkPolicy = Readonly<
  Partial<WorkerOperations> & {
    /** A trusted host adapter may supply a transport, for example a local test proxy. */
    transport?: HttpTransport;
    /** Outermost first. Pass the original input and init through unchanged by default. */
    middleware?: readonly HttpMiddleware[];
    /** Socket/stream transports keep their own protocols and lifetime semantics. */
    constructors?: Constructors;
    sendBeacon?: Navigator["sendBeacon"];
    open?: Window["open"];
    observeNative?: NativeObserver;
    observe?: (sample: NetworkSample) => void;
  }
>;

function monitor(
  report: NonNullable<NetworkPolicy["observe"]>,
): HttpMiddleware {
  return (next) => async (input, init) => {
    const start = performance.now();
    let status: number | null = null;
    let outcome: NetworkSample["outcome"] = "failed";
    try {
      const response = await next(input, init);
      status = response.status;
      outcome = "response";
      return response;
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError")
        outcome = "aborted";
      throw error;
    } finally {
      // No request, URL, headers, body, exception or response text crosses this boundary.
      try {
        report({ durationMs: performance.now() - start, status, outcome });
      } catch {
        // An observer cannot change delivery.
      }
    }
  };
}

export function composeHttp(
  terminal: HttpTransport,
  policy: NetworkPolicy,
): HttpTransport {
  const send = policy.transport ?? terminal;
  const observed = policy.observe ? monitor(policy.observe)(send) : send;
  return (policy.middleware ?? []).reduceRight<HttpTransport>(
    (next, layer) => layer(next),
    observed,
  );
}

/** Opt in only for repeatable, public reads. Each retry passes through the inner layers. */
export function retryTransientRead(
  allowed: (url: string) => boolean,
): HttpMiddleware {
  return (next) => async (input, init) => {
    // Request objects may carry a consumed stream or a navigation. Never reconstruct one.
    if (
      input instanceof Request ||
      init?.credentials !== "omit" ||
      init.body != null ||
      init.headers != null ||
      !["GET", "HEAD"].includes(init.method ?? "GET") ||
      !allowed(String(input))
    )
      return next(input, init);
    const url = String(input);
    const options = { ...init };
    const response = await next(url, options);
    if (
      response.redirected ||
      ![502, 503, 504].includes(response.status) ||
      response.headers.has("retry-after")
    )
      return response;
    void response.body?.cancel().catch(() => undefined);
    await waitForRetry(options.signal);
    options.signal?.throwIfAborted();
    return next(url, options);
  };
}

function waitForRetry(signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, 250);
    function abort() {
      clearTimeout(timer);
      reject(signal?.reason);
    }
    signal?.addEventListener("abort", abort, { once: true });
  });
}

function reportNative(policy: NetworkPolicy, operation: NativeOperation) {
  try {
    policy.observeNative?.(operation);
  } catch {
    /* Optional diagnostics. */
  }
}

// Browser-managed script checks cannot be replayed with fetch. Keep the
// original scope and registration objects under the browser's control.
export function workerOperations(policy: NetworkPolicy): WorkerOperations {
  return {
    registerServiceWorker(container, url, options) {
      reportNative(policy, "registerServiceWorker");
      return policy.registerServiceWorker
        ? policy.registerServiceWorker(container, url, options)
        : container.register(url, options);
    },
    async updateServiceWorker(registration) {
      reportNative(policy, "updateServiceWorker");
      if (policy.updateServiceWorker)
        await policy.updateServiceWorker(registration);
      else await registration.update();
    },
  };
}

// Preserve synchronous results, user activation, native receivers, static
// methods and subclassing. A socket/worker construction is not a fetch retry.
function installNative(platform: Platform, policy: NetworkPolicy): void {
  if (policy.constructors) Object.assign(platform, policy.constructors);
  if (policy.observeNative) {
    for (const name of nativeApis) {
      const ctor = platform[name];
      if (!ctor) continue;
      const wrapped = new Proxy(ctor, {
        construct(target, args, newTarget) {
          reportNative(policy, name);
          return Reflect.construct(target, args, newTarget);
        },
      });
      Object.assign(platform, { [name]: wrapped });
    }
  }
  const nav = platform.navigator;
  const beacon = policy.sendBeacon ?? nav?.sendBeacon;
  if (nav && beacon && (policy.sendBeacon || policy.observeNative)) {
    nav.sendBeacon = (...args) => {
      reportNative(policy, "sendBeacon");
      return beacon.apply(nav, args);
    };
  }
  const open = policy.open ?? platform.open;
  if (open && (policy.open || policy.observeNative)) {
    platform.open = (...args) => {
      reportNative(policy, "open");
      return open.apply(platform, args);
    };
  }
}

const installed = new WeakSet<Platform>();

/**
 * One stable fetch identity for a realm's lifetime, including SDK calls.
 * Never replace a worker's subsequently installed destination filters.
 */
export function installNetwork(
  platform: Platform,
  policy: NetworkPolicy,
): void {
  if (installed.has(platform)) return;
  const transport = composeHttp(platform.fetch.bind(platform), policy);
  installNative(platform, policy);
  platform.fetch = transport;
  installed.add(platform);
}
