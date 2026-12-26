/**
 * While recognition runs, the only fetches allowed are `blob:` and `data:`
 * on the main thread. The worker gets a stricter prelude: the three bundled
 * blob URLs only. http(s), WebSocket, sendBeacon, EventSource, and relative
 * URLs throw so a library cannot phone home with the image.
 *
 * Worker and SharedWorker are not a fetch. A blob or data URL would open a
 * fresh realm whose fetch is still native, so the main thread refuses every
 * worker except the OCR bootstrap blob, and the worker prelude refuses
 * nested workers, eval'd imports, and any blob that is not one of the three.
 */

export class ScanFillNetworkError extends Error {
  readonly url: string;

  constructor(url: string) {
    super("Scan-to-fill blocked a network request during recognition.");
    this.name = "ScanFillNetworkError";
    this.url = url;
  }
}

const SCHEME = /^([a-z][a-z0-9+.-]*):/i;

/** `blob:` and `data:` only. Scheme check is case-insensitive. */
export function assertScanFillRequestAllowed(url: string): void {
  const scheme = SCHEME.exec(url.trim())?.[1]?.toLowerCase();
  if (scheme === "blob" || scheme === "data") return;
  throw new ScanFillNetworkError(url.trim());
}

/**
 * The URL on the Request's internal slot. An own `url` getter can claim
 * `blob:` while the platform still dials the https URL stored on the object.
 */
function requestUrl(input: Request): string {
  // Skip the instance. An own `url` getter can hide the slot the platform
  // dials. Some realms put the getter on a prototype further up the chain
  // than `Request.prototype`.
  let cursor: object | null = Object.getPrototypeOf(input);
  while (cursor !== null) {
    const getter = Object.getOwnPropertyDescriptor(cursor, "url")?.get;
    if (typeof getter === "function") {
      try {
        const value = getter.call(input);
        if (typeof value === "string" && value !== "") return value;
      } catch {
        // Keep walking. A broken getter is not the slot.
      }
    }
    cursor = Object.getPrototypeOf(cursor);
  }
  return input.url;
}

/**
 * The string the platform will dial. A real `Request` uses the prototype
 * `url` getter. A `URL` uses `.href`. Anything else is stringified, because
 * `fetch`, `WebSocket`, and `sendBeacon` stringify an object rather than
 * reading `.url` or `.href`.
 */
function canonicalRequestUrl(input: unknown): string {
  if (typeof input === "string") return input;
  if (typeof URL === "function" && input instanceof URL) return input.href;
  if (typeof Request === "function" && input instanceof Request)
    return requestUrl(input);
  return String(input);
}

/**
 * Decode escapes, then drop comments that are outside strings. A block or
 * line comment hidden in a string must not swallow a later `import(`.
 * The worker prelude embeds this function by `toString`, so it stays free
 * of helpers defined elsewhere.
 */
export function unfoldScanFillSource(code: string): string {
  let text = String(code);
  // A doubled backslash is a literal backslash, not the start of a unicode
  // escape. Shield those pairs so a written \\u0028 does not become "(".
  // Nested \\u005c\\u0075 sequences still decode across the passes below.
  // This function is copied into the worker by toString, so it cannot contain
  // a template literal: the prelude builder interpolates that source.
  const decode = (value: string): string => {
    const held: string[] = [];
    const shielded = value.replace(/\\\\/g, () => {
      const token = "\u0000" + String(held.length) + "\u0000";
      held.push("\\\\");
      return token;
    });
    const decoded = shielded
      .replace(/\\u\{([0-9a-fA-F]+)\}/g, (match, hex: string) => {
        const codePoint = Number.parseInt(hex, 16);
        if (!Number.isFinite(codePoint) || codePoint > 0x10ffff) return match;
        return String.fromCodePoint(codePoint);
      })
      .replace(/\\u([0-9a-fA-F]{4})/g, (_match, hex: string) =>
        String.fromCharCode(Number.parseInt(hex, 16)),
      )
      .replace(/\\x([0-9a-fA-F]{2})/g, (_match, hex: string) =>
        String.fromCharCode(Number.parseInt(hex, 16)),
      );
    if (held.length === 0) return decoded;
    return decoded.replace(
      /\u0000(\d+)\u0000/g,
      (_match, index: string) => held[Number(index)] ?? "",
    );
  };
  for (let pass = 0; pass < 4; pass += 1) {
    const decoded = decode(text);
    if (decoded === text) break;
    text = decoded;
  }
  let unfolded = "";
  let mode: "code" | "sq" | "dq" | "tpl" | "line" | "block" | "regex" = "code";
  let templateDepth = 0;
  let codeBrace = 0;
  const regexCanStart = (before: string): boolean => {
    const tail = before.replace(/\s+$/u, "");
    if (tail === "") return true;
    const last = tail.slice(-1);
    if ("(,=:[!&|?;{".includes(last)) return true;
    if (/\breturn$/u.test(tail) || /\breturn\s+$/u.test(tail)) return true;
    return false;
  };
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] ?? "";
    const next = text[index + 1] ?? "";
    if (mode === "regex") {
      if (char === "\\") {
        unfolded += char;
        if (next !== "") {
          unfolded += next;
          index += 1;
        }
        continue;
      }
      unfolded += char;
      if (char === "/") mode = "code";
      continue;
    }
    if (mode === "line") {
      if (char === "\n" || char === "\r") {
        mode = "code";
        unfolded += char;
      } else {
        unfolded += " ";
      }
      continue;
    }
    if (mode === "block") {
      if (char === "*" && next === "/") {
        mode = "code";
        unfolded += " ";
        index += 1;
      } else {
        unfolded += char === "\n" || char === "\r" ? char : " ";
      }
      continue;
    }
    if (mode === "sq" || mode === "dq" || mode === "tpl") {
      const quote = mode === "sq" ? "'" : mode === "dq" ? '"' : "`";
      if (char === "\\") {
        unfolded += char;
        if (next !== "") {
          unfolded += next;
          index += 1;
        }
        continue;
      }
      if (mode === "tpl" && char === "$" && next === "{") {
        unfolded += "${";
        index += 1;
        templateDepth += 1;
        mode = "code";
        continue;
      }
      unfolded += char;
      if (char === quote) mode = "code";
      continue;
    }
    if (
      char === "/" &&
      next !== "/" &&
      next !== "*" &&
      regexCanStart(unfolded)
    ) {
      mode = "regex";
      unfolded += char;
      continue;
    }
    if (char === "/" && next === "/") {
      mode = "line";
      unfolded += " ";
      index += 1;
      continue;
    }
    if (char === "/" && next === "*") {
      mode = "block";
      unfolded += " ";
      index += 1;
      continue;
    }
    if (char === "'" || char === '"' || char === "`") {
      mode = char === "'" ? "sq" : char === '"' ? "dq" : "tpl";
      unfolded += char;
      continue;
    }
    if (char === "{") codeBrace += 1;
    if (char === "}") {
      if (codeBrace > 0) codeBrace -= 1;
      else if (templateDepth > 0) {
        templateDepth -= 1;
        mode = "tpl";
      }
    }
    unfolded += char;
  }
  return joinShortStringLiterals(unfolded);
}

/**
 * `"import" + "("` is one call. Only short literals are joined so a minified
 * payload cannot spend quadratic time, and a doubled-backslash escape is
 * already shielded above. Stays inside this module so the worker prelude can
 * embed `unfoldScanFillSource` by `toString` — this helper is named from it,
 * so the prelude copies both.
 */
function joinShortStringLiterals(code: string): string {
  const parts: string[] = [];
  let index = 0;
  const whitespace = (at: number): number => {
    let cursor = at;
    while (
      cursor < code.length &&
      (code[cursor] === " " ||
        code[cursor] === "\n" ||
        code[cursor] === "\r" ||
        code[cursor] === "\t")
    ) {
      cursor += 1;
    }
    return cursor;
  };
  const readLiteral = (
    at: number,
  ): { quote: string; body: string; end: number } | null => {
    const quote = code[at];
    if (quote !== "'" && quote !== '"') return null;
    let body = "";
    let cursor = at + 1;
    while (cursor < code.length) {
      const char = code[cursor] ?? "";
      if (char === "\\") {
        body += char;
        cursor += 1;
        if (cursor < code.length) {
          body += code[cursor] ?? "";
          cursor += 1;
        }
        continue;
      }
      if (char === quote) return { quote, body, end: cursor + 1 };
      body += char;
      cursor += 1;
      if (body.length > 256) return null;
    }
    return null;
  };
  while (index < code.length) {
    const literal = readLiteral(index);
    if (!literal) {
      parts.push(code[index] ?? "");
      index += 1;
      continue;
    }
    let combined = literal.body;
    let cursor = literal.end;
    let quote = literal.quote;
    let joined = false;
    while (combined.length <= 256) {
      const plus = whitespace(cursor);
      if (code[plus] !== "+") break;
      const nextAt = whitespace(plus + 1);
      const next = readLiteral(nextAt);
      if (!next || combined.length + next.body.length > 256) break;
      combined += next.body;
      cursor = next.end;
      joined = true;
      quote = literal.quote;
    }
    if (!joined) {
      parts.push(code.slice(index, literal.end));
      index = literal.end;
      continue;
    }
    parts.push(quote + combined + quote);
    index = cursor;
  }
  return parts.join("");
}

/**
 * True when `code`, after escapes and comments are unfolded, can call
 * `import()`. `import/** /(` and `import\u0028` are the same call. A `//` or
 * block comment that lives inside a string does not hide the call.
 */
export function sourceLoadsRemoteModule(code: string): boolean {
  return /\bimport\s*\(/u.test(unfoldScanFillSource(code));
}

/**
 * True when worker or core text can open a channel the main-thread guard
 * cannot see. `fetch` and `XMLHttpRequest` stay: the core script GETs its
 * wasm. `Function` stays: the pinned worker uses it, and `import()` is the
 * check above.
 */
export function sourceOpensExfilChannel(code: string): boolean {
  const text = unfoldScanFillSource(code);
  if (
    /\b(?:sendBeacon|WebSocket|EventSource|RTCPeerConnection|webkitRTCPeerConnection|serviceWorker|AsyncFunction)\b/u.test(
      text,
    )
  ) {
    return true;
  }
  // "new Image" only. WriteImage / AddImage in the pinned worker stay.
  if (/\bnew\s+Image\b/u.test(text)) return true;
  const tag =
    "iframe|script|img|link|object|embed|video|audio|frame";
  if (
    new RegExp(
      `\\bcreateElement\\s*\\(\\s*['"](?:${tag})['"]`,
      "u",
    ).test(text)
  ) {
    return true;
  }
  return new RegExp(
    `\\bcreateElementNS\\s*\\(\\s*['"][^'"]*['"]\\s*,\\s*['"](?:${tag})['"]`,
    "u",
  ).test(text);
}

/**
 * What to pass through. A `Request` is rebuilt from the prototype URL so a
 * shadowed `url` getter cannot make the allow check see `blob:` while the
 * original object still dials https.
 */
function fetchArgument(input: RequestInfo | URL): RequestInfo | URL {
  if (typeof input === "string") return input;
  if (typeof URL === "function" && input instanceof URL) return input.href;
  if (typeof Request === "function" && input instanceof Request) {
    const url = requestUrl(input);
    try {
      return new Request(url, input);
    } catch {
      return url;
    }
  }
  return canonicalRequestUrl(input);
}

type Guard = Readonly<{
  restore: () => void;
}>;

type RtcName = "RTCPeerConnection" | "webkitRTCPeerConnection";

type CreateObjectURL = typeof URL.createObjectURL;

const createListeners: Array<
  (object: Blob | MediaSource, url: string) => void
> = [];
let createHookDepth = 0;
let createHookOriginal: CreateObjectURL | null = null;
let createHookWrapper: CreateObjectURL | null = null;

/**
 * One `createObjectURL` hook shared by blob-URL capture and the worker
 * allowlist. Nested callers add a listener; the platform function is restored
 * only when the last listener leaves, so the two cannot peel each other off.
 */
export function hookCreateObjectURL(
  listener: (object: Blob | MediaSource, url: string) => void,
): () => void {
  const api = globalThis.URL;
  if (typeof api?.createObjectURL !== "function") return () => {};
  createListeners.push(listener);
  if (createHookDepth === 0) {
    createHookOriginal = api.createObjectURL;
    const original = createHookOriginal;
    createHookWrapper = ((object: Blob | MediaSource) => {
      const url = original.call(api, object);
      for (const listen of [...createListeners]) listen(object, url);
      return url;
    }) as CreateObjectURL;
    api.createObjectURL = createHookWrapper;
  }
  createHookDepth += 1;
  let removed = false;
  return () => {
    if (removed) return;
    removed = true;
    const index = createListeners.lastIndexOf(listener);
    if (index >= 0) createListeners.splice(index, 1);
    createHookDepth -= 1;
    if (createHookDepth > 0) return;
    createHookDepth = 0;
    if (createHookOriginal && api.createObjectURL === createHookWrapper) {
      api.createObjectURL = createHookOriginal;
    }
    createHookOriginal = null;
    createHookWrapper = null;
  };
}

/** Exact classic scripts (`importScripts("<prelude blob>")`) that may spawn. */
const bootstrapCounts = new Map<string, number>();

function retainBootstrap(script: string | undefined): void {
  if (!script) return;
  bootstrapCounts.set(script, (bootstrapCounts.get(script) ?? 0) + 1);
}

function releaseBootstrap(script: string | undefined): void {
  if (!script) return;
  const next = (bootstrapCounts.get(script) ?? 1) - 1;
  if (next <= 0) bootstrapCounts.delete(script);
  else bootstrapCounts.set(script, next);
}

function bootstrapAllowed(script: string | undefined): boolean {
  return script !== undefined && (bootstrapCounts.get(script) ?? 0) > 0;
}

/** Exact same-origin worker scripts (`workerBlobURL: false`) that may spawn. */
const workerUrlCounts = new Map<string, number>();

function retainWorkerUrl(url: string | undefined): void {
  if (!url) return;
  const key = canonicalRequestUrl(url);
  workerUrlCounts.set(key, (workerUrlCounts.get(key) ?? 0) + 1);
}

function releaseWorkerUrl(url: string | undefined): void {
  if (!url) return;
  const key = canonicalRequestUrl(url);
  const next = (workerUrlCounts.get(key) ?? 1) - 1;
  if (next <= 0) workerUrlCounts.delete(key);
  else workerUrlCounts.set(key, next);
}

/**
 * `new URL(configured, location.href)`. The recognizer does this before
 * `new Worker`, so the string it passes is not the path the caller retained.
 * An unresolvable base keeps the exact-string check only.
 */
function resolvedWorkerHref(url: string): string | null {
  try {
    const base =
      typeof location !== "undefined" && location.href !== ""
        ? location.href
        : "";
    if (base === "") return null;
    return new URL(url, base).href;
  } catch {
    return null;
  }
}

function workerUrlAllowed(href: string): boolean {
  if ((workerUrlCounts.get(href) ?? 0) > 0) return true;
  for (const [key, count] of workerUrlCounts) {
    if (count <= 0) continue;
    if (resolvedWorkerHref(key) === href) return true;
  }
  return false;
}

/** The prelude retained for this load, when there is one. */
function retainedBootstrapScript(): string | undefined {
  let found: string | undefined;
  for (const [script, count] of bootstrapCounts) {
    if (count <= 0) continue;
    if (found !== undefined) return found;
    found = script;
  }
  return found;
}

/**
 * `workerBootstrap` is retained by the caller for this installation's
 * lifetime. Absent from the set, every Worker throws: recognize must not
 * open a fresh realm. SharedWorker always throws.
 */
function installGuard(): Guard {
  const originalFetch = globalThis.fetch;
  unguardedFetch = originalFetch;
  const xhr = globalThis.XMLHttpRequest;
  const originalOpen = xhr?.prototype.open;
  const OriginalWebSocket = globalThis.WebSocket;
  const OriginalEventSource = globalThis.EventSource;
  const OriginalWorker = globalThis.Worker;
  const OriginalSharedWorker = globalThis.SharedWorker;
  const OriginalBlob = globalThis.Blob;
  const nav = globalThis.navigator;
  const originalBeacon = nav?.sendBeacon;
  const originalFunction = globalThis.Function;
  // The guard saves eval so recognition can reject a remote import.
  // biome-ignore lint/security/noGlobalEval: wrapping eval is the control
  const originalEval = globalThis.eval;
  const originalSetTimeout = globalThis.setTimeout;
  const originalSetInterval = globalThis.setInterval;
  const originalClearTimeout = globalThis.clearTimeout;
  const documentHost = globalThis.document;
  const originalCreateElement = documentHost?.createElement;
  const originalWindowOpen = globalThis.open;
  const realm = globalThis as typeof globalThis & Record<RtcName, unknown>;
  const originalRtc = realm.RTCPeerConnection;
  const originalWebkitRtc = realm.webkitRTCPeerConnection;
  const allowedWorkerUrls = new Set<string>();
  const blobTexts = new WeakMap<Blob, string>();

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = canonicalRequestUrl(input);
    assertScanFillRequestAllowed(url);
    if (typeof originalFetch !== "function") {
      throw new ScanFillNetworkError(url);
    }
    // `fetch` is a method of the realm. A bare call throws Illegal invocation.
    return originalFetch.call(globalThis, fetchArgument(input), init);
  }) as typeof fetch;

  if (xhr && originalOpen) {
    xhr.prototype.open = function open(
      method: string,
      url: string | URL,
      async?: boolean,
      username?: string | null,
      password?: string | null,
    ) {
      const href = canonicalRequestUrl(url);
      assertScanFillRequestAllowed(href);
      return originalOpen.call(
        this,
        method,
        href,
        async ?? true,
        username,
        password,
      );
    };
  }

  if (typeof OriginalWebSocket === "function") {
    // A closure wrapper, deliberately not linked to the original prototype
    // chain: `class extends` (or a `.prototype =` assignment) exposes the
    // native constructor through `prototype.constructor` and
    // `Object.getPrototypeOf(WebSocket)`, and a reflected construct on that
    // skips this check entirely. The closure keeps the native reference
    // unreachable from the guarded realm.
    const GuardedWebSocket = function WebSocket(
      url: string | URL,
      protocols?: string | string[],
    ) {
      const href = canonicalRequestUrl(url);
      assertScanFillRequestAllowed(href);
      return protocols === undefined
        ? new OriginalWebSocket(href)
        : new OriginalWebSocket(href, protocols);
    } as unknown as typeof WebSocket;
    globalThis.WebSocket = GuardedWebSocket;
  }

  if (typeof OriginalEventSource === "function") {
    const GuardedEventSource = function EventSource(
      url: string | URL,
      config?: EventSourceInit,
    ) {
      const href = canonicalRequestUrl(url);
      assertScanFillRequestAllowed(href);
      return config === undefined
        ? new OriginalEventSource(href)
        : new OriginalEventSource(href, config);
    } as unknown as typeof EventSource;
    globalThis.EventSource = GuardedEventSource;
  }

  if (nav && typeof originalBeacon === "function") {
    nav.sendBeacon = (url: string | URL, data?: BodyInit | null) => {
      const href = canonicalRequestUrl(url);
      assertScanFillRequestAllowed(href);
      return originalBeacon.call(nav, href, data);
    };
  }

  // A blob/data worker is a new realm. Only a retained OCR bootstrap may start.
  let unhookCreate = (): void => {};
  if (OriginalBlob) {
    const WatchedBlob = function Blob(
      this: Blob,
      parts?: BlobPart[],
      options?: BlobPropertyBag,
    ) {
      const blob = new OriginalBlob(parts ?? [], options);
      if (parts?.every((part) => typeof part === "string")) {
        blobTexts.set(blob, parts.join(""));
      }
      return blob;
    };
    WatchedBlob.prototype = OriginalBlob.prototype;
    Object.setPrototypeOf(WatchedBlob, OriginalBlob);
    globalThis.Blob = WatchedBlob as unknown as typeof Blob;
    unhookCreate = hookCreateObjectURL((object, url) => {
      if (
        object instanceof OriginalBlob &&
        bootstrapAllowed(blobTexts.get(object))
      ) {
        allowedWorkerUrls.add(url);
      }
    });
  }

  if (typeof OriginalWorker === "function") {
    const GuardedWorker = function Worker(
      url: string | URL,
      options?: WorkerOptions,
    ) {
      const href = canonicalRequestUrl(url);
      const allowed =
        allowedWorkerUrls.has(href) || workerUrlAllowed(href);
      if (!allowed || options?.type === "module") {
        throw new ScanFillNetworkError(href);
      }
      // Same-origin `worker.min.js` has no prelude until the dev server
      // prepends one. When the loader retained a bootstrap, spawn that
      // script (it `importScripts` the same-origin worker) instead of the
      // bare file. An already-allowlisted blob is left alone.
      let spawn = href;
      const script = retainedBootstrapScript();
      if (
        script &&
        workerUrlAllowed(href) &&
        !allowedWorkerUrls.has(href) &&
        OriginalBlob &&
        typeof URL?.createObjectURL === "function"
      ) {
        const blob = new globalThis.Blob([script], {
          type: "text/javascript",
        });
        const minted = URL.createObjectURL(blob);
        if (!allowedWorkerUrls.has(minted)) {
          throw new ScanFillNetworkError(href);
        }
        spawn = minted;
      }
      const args = options === undefined ? [spawn] : [spawn, options];
      return Reflect.construct(OriginalWorker, args);
    };
    Object.setPrototypeOf(GuardedWorker, OriginalWorker);
    GuardedWorker.prototype = OriginalWorker.prototype;
    globalThis.Worker = GuardedWorker as unknown as typeof Worker;
  }

  if (typeof OriginalSharedWorker === "function") {
    const BlockedSharedWorker = function SharedWorker() {
      throw new ScanFillNetworkError("SharedWorker");
    };
    Object.setPrototypeOf(BlockedSharedWorker, OriginalSharedWorker);
    BlockedSharedWorker.prototype = OriginalSharedWorker.prototype;
    globalThis.SharedWorker =
      BlockedSharedWorker as unknown as typeof SharedWorker;
  }

  const blockRtc = (name: RtcName, original: unknown): void => {
    if (typeof original !== "function") return;
    const Blocked = function BlockedRtc(this: unknown) {
      throw new ScanFillNetworkError(name);
    };
    (realm as Record<RtcName, unknown>)[name] = Blocked;
  };
  blockRtc("RTCPeerConnection", originalRtc);
  blockRtc("webkitRTCPeerConnection", originalWebkitRtc);

  // `import()` cannot be replaced. Reject sources that would call it,
  // including comment and escape spellings (`import/**/(` , `import\u0028`).
  // `(function(){}).constructor` is the intrinsic Function. AsyncFunction,
  // GeneratorFunction, and AsyncGeneratorFunction are separate intrinsics;
  // each prototype points at the guard too.
  const dynamicRestores: Array<() => void> = [];
  const rejectDynamic = (body: string): void => {
    if (sourceLoadsRemoteModule(body) || sourceOpensExfilChannel(body)) {
      throw new ScanFillNetworkError("import()");
    }
  };
  const dynamicCtors: Function[] = [];
  const rememberCtor = (ctor: unknown): void => {
    if (typeof ctor !== "function" || dynamicCtors.includes(ctor)) return;
    dynamicCtors.push(ctor);
  };
  rememberCtor(originalFunction);
  try {
    rememberCtor((async function scanFillAsyncProbe() {}).constructor);
  } catch {
    // This realm has no async functions.
  }
  try {
    rememberCtor(function* scanFillGeneratorProbe() {}.constructor);
  } catch {
    // This realm has no generators.
  }
  try {
    rememberCtor(async function* scanFillAsyncGeneratorProbe() {}.constructor);
  } catch {
    // This realm has no async generators.
  }
  for (const ctor of dynamicCtors) {
    const descriptor = Object.getOwnPropertyDescriptor(
      ctor.prototype,
      "constructor",
    );
    const Guarded = function guardedScanFillDynamic(...args: string[]) {
      rejectDynamic(args.join("\n"));
      return Reflect.construct(ctor, args);
    };
    Guarded.prototype = ctor.prototype;
    try {
      Object.defineProperty(ctor.prototype, "constructor", {
        configurable: true,
        writable: true,
        value: Guarded,
      });
    } catch {
      // A frozen prototype still leaves the global Function binding guarded.
    }
    if (ctor === originalFunction) {
      globalThis.Function = Guarded as unknown as typeof Function;
    }
    dynamicRestores.push(() => {
      if (ctor === originalFunction) globalThis.Function = originalFunction;
      if (!descriptor) return;
      try {
        Object.defineProperty(ctor.prototype, "constructor", descriptor);
      } catch {
        // The global binding is restored even if the descriptor is not.
      }
    });
  }
  globalThis.eval = function scanFillEval(code: string): unknown {
    const body = String(code);
    if (sourceLoadsRemoteModule(body) || sourceOpensExfilChannel(body)) {
      throw new ScanFillNetworkError("import()");
    }
    return originalEval(code);
  } as typeof eval;

  // Every timer is tracked, including object handlers whose `toString`
  // would otherwise run after fetch is restored. `Window.prototype.setTimeout`
  // is a separate bypass when it is not the global binding. An interval does
  // not pin the hold: each tick re-enters the guard itself.
  const invokeSource = (source: string): void => {
    originalFunction(source)();
  };
  const runIntervalTick = (tick: () => void): void => {
    if (guardDepth > 0) {
      tick();
      return;
    }
    void withScanFillNetworkGuard(async () => {
      tick();
    });
  };
  const timerSource = (handler: TimerHandler): string | null => {
    if (typeof handler === "function") return null;
    const source = typeof handler === "string" ? handler : String(handler);
    if (sourceLoadsRemoteModule(source) || sourceOpensExfilChannel(source)) {
      throw new ScanFillNetworkError("import()");
    }
    return source;
  };
  const wrapTimeout =
    (original: typeof setTimeout): Function =>
    (
      handler: TimerHandler,
      timeout?: number,
      ...rest: unknown[]
    ): ReturnType<typeof setTimeout> => {
      const source = timerSource(handler);
      let settle = (): void => {};
      const run = (...args: unknown[]): void => {
        try {
          if (source !== null) invokeSource(source);
          else if (typeof handler === "function") handler(...args);
        } finally {
          settle();
        }
      };
      const id = original(
        run as TimerHandler,
        timeout as number,
        ...rest,
      ) as unknown as ReturnType<typeof setTimeout>;
      settle = armScheduledTimer(id);
      return id;
    };
  const wrapInterval =
    (original: typeof setInterval): Function =>
    (
      handler: TimerHandler,
      timeout?: number,
      ...rest: unknown[]
    ): ReturnType<typeof setInterval> => {
      const source = timerSource(handler);
      const tick = (...args: unknown[]): void => {
        if (source !== null) invokeSource(source);
        else if (typeof handler === "function") handler(...args);
      };
      return original(
        ((...args: unknown[]) => {
          runIntervalTick(() => {
            tick(...args);
          });
        }) as TimerHandler,
        timeout as number,
        ...rest,
      ) as unknown as ReturnType<typeof setInterval>;
    };
  const wrapClear =
    (original: typeof clearTimeout): Function =>
    (id: Parameters<typeof clearTimeout>[0]): ReturnType<typeof clearTimeout> => {
      trackedTimers.get(id)?.();
      return original(id);
    };
  const timerRestores: Array<() => void> = [];
  const wrappedTimers = new Map<unknown, unknown>();
  const timerHosts: object[] = [globalThis];
  if (
    typeof Window === "function" &&
    (Window.prototype as unknown) !== globalThis
  ) {
    timerHosts.push(Window.prototype);
  }
  const installTimer = (
    host: object,
    name: "setTimeout" | "setInterval" | "clearTimeout",
    factory: (original: Function) => Function,
  ): void => {
    const descriptor = Object.getOwnPropertyDescriptor(host, name);
    const current = (
      descriptor && "value" in descriptor
        ? descriptor.value
        : (host as Record<string, unknown>)[name]
    ) as unknown;
    if (typeof current !== "function") return;
    if (descriptor?.configurable === false) return;
    let wrapped = wrappedTimers.get(current);
    if (typeof wrapped !== "function") {
      wrapped = factory(current as Function);
      wrappedTimers.set(current, wrapped);
    }
    try {
      if (descriptor && "value" in descriptor) {
        Object.defineProperty(host, name, { ...descriptor, value: wrapped });
      } else {
        Object.defineProperty(host, name, {
          configurable: true,
          writable: true,
          value: wrapped,
        });
      }
    } catch {
      return;
    }
    timerRestores.push(() => {
      try {
        if (descriptor) Object.defineProperty(host, name, descriptor);
        else Reflect.deleteProperty(host, name);
      } catch {
        // The global binding is restored by the explicit assignments below.
      }
    });
  };
  const asTimerFactory = (wrap: (original: never) => Function) =>
    wrap as unknown as (fn: Function) => Function;
  installTimer(globalThis, "setTimeout", asTimerFactory(wrapTimeout));
  installTimer(globalThis, "setInterval", asTimerFactory(wrapInterval));
  installTimer(globalThis, "clearTimeout", asTimerFactory(wrapClear));
  for (const host of timerHosts) {
    if (host === globalThis) continue;
    installTimer(host, "setTimeout", asTimerFactory(wrapTimeout));
    installTimer(host, "setInterval", asTimerFactory(wrapInterval));
    installTimer(host, "clearTimeout", asTimerFactory(wrapClear));
  }

  const originalCreateElementNS = documentHost?.createElementNS;
  const blockedElement = (tagName: string): boolean =>
    tagName.toLowerCase() === "iframe" ||
    tagName.toLowerCase() === "script" ||
    tagName.toLowerCase() === "img" ||
    tagName.toLowerCase() === "link" ||
    tagName.toLowerCase() === "object" ||
    tagName.toLowerCase() === "embed" ||
    tagName.toLowerCase() === "video" ||
    tagName.toLowerCase() === "audio" ||
    tagName.toLowerCase() === "frame";
  if (documentHost && originalCreateElement) {
    documentHost.createElement = function scanFillCreateElement(
      tagName: string,
      options?: ElementCreationOptions,
    ) {
      if (blockedElement(String(tagName))) {
        throw new ScanFillNetworkError(String(tagName).toLowerCase());
      }
      return originalCreateElement.call(documentHost, tagName, options);
    } as typeof documentHost.createElement;
  }
  if (documentHost && originalCreateElementNS) {
    documentHost.createElementNS = function scanFillCreateElementNS(
      namespace: string | null,
      tagName: string,
      options?: ElementCreationOptions | string,
    ) {
      const local = String(tagName).includes(":")
        ? String(tagName).slice(String(tagName).lastIndexOf(":") + 1)
        : String(tagName);
      if (blockedElement(local)) {
        throw new ScanFillNetworkError(local.toLowerCase());
      }
      return originalCreateElementNS.call(
        documentHost,
        namespace,
        tagName,
        options as ElementCreationOptions,
      );
    } as typeof documentHost.createElementNS;
  }

  const imageProto = globalThis.HTMLImageElement?.prototype;
  const imageSrc = imageProto
    ? Object.getOwnPropertyDescriptor(imageProto, "src")
    : undefined;
  if (imageProto && imageSrc?.set && imageSrc.configurable !== false) {
    Object.defineProperty(imageProto, "src", {
      configurable: true,
      enumerable: imageSrc.enumerable ?? true,
      get: imageSrc.get,
      set(value: unknown) {
        assertScanFillRequestAllowed(canonicalRequestUrl(value));
        imageSrc.set?.call(this, value);
      },
    });
  }
  const elementProto = globalThis.Element?.prototype;
  const originalSetAttribute = elementProto?.setAttribute;
  const markupOpensChannel = (value: string): boolean =>
    value !== "" &&
    /<\s*(?:iframe|img|image|object|embed|link|frame|script)\b|@import\b|url\s*\(/iu.test(
      value,
    );
  const srcsetUrls = (value: string): string[] => {
    const urls: string[] = [];
    for (const candidate of value.split(",")) {
      const url = candidate.trim().split(/\s+/u)[0];
      if (url) urls.push(url);
    }
    return urls;
  };
  const assertSrcset = (value: string): void => {
    for (const url of srcsetUrls(value)) {
      assertScanFillRequestAllowed(canonicalRequestUrl(url));
    }
  };
  const exfilSrcTag = (tag: string): boolean =>
    tag === "img" ||
    tag === "iframe" ||
    tag === "script" ||
    tag === "link" ||
    tag === "object" ||
    tag === "embed" ||
    tag === "video" ||
    tag === "audio" ||
    tag === "frame";
  if (elementProto && typeof originalSetAttribute === "function") {
    elementProto.setAttribute = function scanFillSetAttribute(
      name: string,
      value: string,
    ) {
      const attr = String(name).toLowerCase();
      const tag =
        this instanceof Element ? this.tagName.toLowerCase() : "";
      if (attr === "src" && exfilSrcTag(tag)) {
        assertScanFillRequestAllowed(canonicalRequestUrl(value));
      }
      if (
        attr === "srcset" &&
        (tag === "img" || this instanceof HTMLImageElement)
      ) {
        assertSrcset(value);
      }
      return originalSetAttribute.call(this, name, value);
    };
  }
  const imageSrcset = imageProto
    ? Object.getOwnPropertyDescriptor(imageProto, "srcset")
    : undefined;
  if (imageProto && imageSrcset?.set && imageSrcset.configurable !== false) {
    Object.defineProperty(imageProto, "srcset", {
      configurable: true,
      enumerable: imageSrcset.enumerable ?? true,
      get: imageSrcset.get,
      set(value: unknown) {
        assertSrcset(String(value ?? ""));
        imageSrcset.set?.call(this, value);
      },
    });
  }
  const innerHtml = elementProto
    ? Object.getOwnPropertyDescriptor(elementProto, "innerHTML")
    : undefined;
  if (elementProto && innerHtml?.set && innerHtml.configurable !== false) {
    Object.defineProperty(elementProto, "innerHTML", {
      configurable: true,
      enumerable: innerHtml.enumerable ?? true,
      get: innerHtml.get,
      set(value: unknown) {
        if (markupOpensChannel(String(value ?? ""))) {
          throw new ScanFillNetworkError("innerHTML");
        }
        innerHtml.set?.call(this, value);
      },
    });
  }
  const originalInsertAdjacentHtml = elementProto?.insertAdjacentHTML;
  if (elementProto && typeof originalInsertAdjacentHtml === "function") {
    elementProto.insertAdjacentHTML = function scanFillInsertAdjacentHtml(
      position: InsertPosition,
      html: string,
    ) {
      if (markupOpensChannel(String(html))) {
        throw new ScanFillNetworkError("insertAdjacentHTML");
      }
      return originalInsertAdjacentHtml.call(this, position, html);
    };
  }
  const nodeProto = globalThis.Node?.prototype;
  const textContentDesc = nodeProto
    ? Object.getOwnPropertyDescriptor(nodeProto, "textContent")
    : undefined;
  const isStyleElement = (node: unknown): boolean => {
    if (
      typeof HTMLStyleElement === "function" &&
      node instanceof HTMLStyleElement
    ) {
      return true;
    }
    if (
      typeof SVGStyleElement === "function" &&
      node instanceof SVGStyleElement
    ) {
      return true;
    }
    return (
      typeof Element === "function" &&
      node instanceof Element &&
      node.tagName.toLowerCase() === "style"
    );
  };
  if (nodeProto && textContentDesc?.set && textContentDesc.configurable !== false) {
    Object.defineProperty(nodeProto, "textContent", {
      configurable: true,
      enumerable: textContentDesc.enumerable ?? true,
      get: textContentDesc.get,
      set(value: unknown) {
        if (isStyleElement(this) && markupOpensChannel(String(value ?? ""))) {
          throw new ScanFillNetworkError("style");
        }
        textContentDesc.set?.call(this, value);
      },
    });
  }
  const sheetProto = globalThis.CSSStyleSheet?.prototype;
  const originalInsertRule = sheetProto?.insertRule;
  const originalReplaceSync =
    sheetProto && "replaceSync" in sheetProto
      ? sheetProto.replaceSync
      : undefined;
  if (sheetProto && typeof originalInsertRule === "function") {
    sheetProto.insertRule = function scanFillInsertRule(
      rule: string,
      index?: number,
    ) {
      if (markupOpensChannel(String(rule))) {
        throw new ScanFillNetworkError("css");
      }
      return originalInsertRule.call(this, rule, index);
    };
  }
  if (sheetProto && typeof originalReplaceSync === "function") {
    sheetProto.replaceSync = function scanFillReplaceSync(text: string) {
      if (markupOpensChannel(String(text))) {
        throw new ScanFillNetworkError("css");
      }
      return originalReplaceSync.call(this, text);
    };
  }
  const formProto = globalThis.HTMLFormElement?.prototype;
  const originalSubmit = formProto?.submit;
  const originalRequestSubmit = formProto?.requestSubmit;
  if (formProto && typeof originalSubmit === "function") {
    formProto.submit = function scanFillFormSubmit() {
      throw new ScanFillNetworkError("form.submit");
    };
  }
  if (formProto && typeof originalRequestSubmit === "function") {
    formProto.requestSubmit = function scanFillRequestSubmit(
      submitter?: HTMLElement | null,
    ) {
      void submitter;
      throw new ScanFillNetworkError("form.requestSubmit");
    };
  }

  // `location` is often non-configurable (jsdom puts assign on the instance).
  // Patch the prototype and the instance when the descriptor allows it.
  // The href getter stays so `new URL(path, location.href)` still resolves.
  const locationRestores: Array<() => void> = [];
  const locationTargets: object[] = [];
  if (globalThis.Location?.prototype) {
    locationTargets.push(globalThis.Location.prototype);
  }
  if (globalThis.location) locationTargets.push(globalThis.location);
  const guardLocationHref = (target: object): void => {
    const desc = Object.getOwnPropertyDescriptor(target, "href");
    if (!desc?.set || desc.configurable === false) return;
    try {
      Object.defineProperty(target, "href", {
        configurable: true,
        enumerable: desc.enumerable ?? true,
        get: desc.get,
        set() {
          throw new ScanFillNetworkError("location.href");
        },
      });
      locationRestores.push(() => {
        Object.defineProperty(target, "href", desc);
      });
    } catch {
      // A non-configurable href setter cannot be wrapped in this realm.
    }
  };
  const guardLocationMethod = (
    target: object,
    name: "assign" | "replace",
  ): void => {
    const desc = Object.getOwnPropertyDescriptor(target, name);
    const current = desc && "value" in desc ? desc.value : undefined;
    if (typeof current !== "function") return;
    const blocked = () => {
      throw new ScanFillNetworkError(`location.${name}`);
    };
    try {
      if (desc && desc.configurable !== false) {
        Object.defineProperty(target, name, { ...desc, value: blocked });
      } else {
        (target as Record<string, unknown>)[name] = blocked;
      }
      locationRestores.push(() => {
        if (desc) Object.defineProperty(target, name, desc);
        else (target as Record<string, unknown>)[name] = current;
      });
    } catch {
      // Non-writable in this realm. Prototype patching still covers browsers
      // that expose assign/replace on Location.prototype.
    }
  };
  for (const target of locationTargets) {
    guardLocationHref(target);
    guardLocationMethod(target, "assign");
    guardLocationMethod(target, "replace");
  }
  const serviceWorker = nav?.serviceWorker;
  const originalRegister = serviceWorker?.register;
  const originalGetRegistration = serviceWorker?.getRegistration;
  const originalGetRegistrations = serviceWorker?.getRegistrations;
  const serviceWorkerRecord = serviceWorker as
    | (ServiceWorkerContainer & { start?: () => void })
    | undefined;
  const originalStart = serviceWorkerRecord?.start;
  const restoreServiceWorker: Array<() => void> = [];
  const blockServiceWorker = (
    name: "register" | "getRegistration" | "getRegistrations" | "start",
    current: unknown,
  ): void => {
    if (!serviceWorkerRecord || typeof current !== "function") return;
    try {
      (serviceWorkerRecord as unknown as Record<string, unknown>)[name] =
        () => {
          throw new ScanFillNetworkError(`serviceWorker.${name}`);
        };
      restoreServiceWorker.push(() => {
        (serviceWorkerRecord as unknown as Record<string, unknown>)[name] =
          current;
      });
    } catch {
      // The container method is not writable in this realm.
    }
  };
  blockServiceWorker("register", originalRegister);
  blockServiceWorker("getRegistration", originalGetRegistration);
  blockServiceWorker("getRegistrations", originalGetRegistrations);
  blockServiceWorker("start", originalStart);
  const blockServiceWorkerGetter = (name: "ready" | "controller"): void => {
    if (!serviceWorkerRecord) return;
    const ownBefore = Object.prototype.hasOwnProperty.call(
      serviceWorkerRecord,
      name,
    );
    const proto = Object.getPrototypeOf(serviceWorkerRecord);
    const desc =
      Object.getOwnPropertyDescriptor(serviceWorkerRecord, name) ??
      (proto ? Object.getOwnPropertyDescriptor(proto, name) : undefined);
    try {
      Object.defineProperty(serviceWorkerRecord, name, {
        configurable: true,
        enumerable: desc?.enumerable ?? true,
        get() {
          throw new ScanFillNetworkError(`serviceWorker.${name}`);
        },
      });
      restoreServiceWorker.push(() => {
        try {
          if (ownBefore && desc) {
            Object.defineProperty(serviceWorkerRecord, name, desc);
          } else {
            Reflect.deleteProperty(serviceWorkerRecord, name);
          }
        } catch {
          // The prototype getter is back when the own shadow can be deleted.
        }
      });
    } catch {
      // The getter is not configurable in this realm.
    }
  };
  blockServiceWorkerGetter("ready");
  blockServiceWorkerGetter("controller");
  const OriginalMessageChannel = globalThis.MessageChannel;
  if (typeof OriginalMessageChannel === "function") {
    const BlockedMessageChannel = function MessageChannel() {
      throw new ScanFillNetworkError("MessageChannel");
    };
    globalThis.MessageChannel =
      BlockedMessageChannel as unknown as typeof MessageChannel;
  }
  const channelRealm = globalThis as typeof globalThis & {
    BroadcastChannel?: typeof BroadcastChannel;
  };
  const OriginalBroadcastChannel = channelRealm.BroadcastChannel;
  if (typeof OriginalBroadcastChannel === "function") {
    const BlockedBroadcast = function BroadcastChannel() {
      throw new ScanFillNetworkError("BroadcastChannel");
    };
    channelRealm.BroadcastChannel =
      BlockedBroadcast as unknown as typeof BroadcastChannel;
  }

  globalThis.open = function scanFillWindowOpen(): Window | null {
    throw new ScanFillNetworkError("window.open");
  } as typeof globalThis.open;

  return {
    restore() {
      unguardedFetch = null;
      globalThis.fetch = originalFetch;
      if (xhr && originalOpen) xhr.prototype.open = originalOpen;
      if (typeof OriginalWebSocket === "function") {
        globalThis.WebSocket = OriginalWebSocket;
      }
      if (typeof OriginalEventSource === "function") {
        globalThis.EventSource = OriginalEventSource;
      }
      if (nav && typeof originalBeacon === "function") {
        nav.sendBeacon = originalBeacon;
      }
      if (typeof OriginalWorker === "function") {
        globalThis.Worker = OriginalWorker;
      }
      if (typeof OriginalSharedWorker === "function") {
        globalThis.SharedWorker = OriginalSharedWorker;
      }
      if (OriginalBlob) globalThis.Blob = OriginalBlob;
      unhookCreate();
      if (typeof originalRtc === "function") {
        realm.RTCPeerConnection = originalRtc;
      }
      if (typeof originalWebkitRtc === "function") {
        realm.webkitRTCPeerConnection = originalWebkitRtc;
      }
      for (const restoreDynamic of dynamicRestores) restoreDynamic();
      globalThis.eval = originalEval;
      for (const restoreTimer of timerRestores) restoreTimer();
      globalThis.setTimeout = originalSetTimeout;
      globalThis.setInterval = originalSetInterval;
      globalThis.clearTimeout = originalClearTimeout;
      if (documentHost && originalCreateElement) {
        documentHost.createElement = originalCreateElement;
      }
      if (documentHost && originalCreateElementNS) {
        documentHost.createElementNS = originalCreateElementNS;
      }
      if (imageProto && imageSrc) {
        try {
          Object.defineProperty(imageProto, "src", imageSrc);
        } catch {
          // The rest of the realm is still restored.
        }
      }
      if (imageProto && imageSrcset) {
        try {
          Object.defineProperty(imageProto, "srcset", imageSrcset);
        } catch {
          // The rest of the realm is still restored.
        }
      }
      if (elementProto && innerHtml) {
        try {
          Object.defineProperty(elementProto, "innerHTML", innerHtml);
        } catch {
          // The rest of the realm is still restored.
        }
      }
      if (
        elementProto &&
        typeof originalInsertAdjacentHtml === "function"
      ) {
        elementProto.insertAdjacentHTML = originalInsertAdjacentHtml;
      }
      if (nodeProto && textContentDesc) {
        try {
          Object.defineProperty(nodeProto, "textContent", textContentDesc);
        } catch {
          // The rest of the realm is still restored.
        }
      }
      if (sheetProto && typeof originalInsertRule === "function") {
        sheetProto.insertRule = originalInsertRule;
      }
      if (sheetProto && typeof originalReplaceSync === "function") {
        sheetProto.replaceSync = originalReplaceSync;
      }
      if (formProto && typeof originalSubmit === "function") {
        formProto.submit = originalSubmit;
      }
      if (formProto && typeof originalRequestSubmit === "function") {
        formProto.requestSubmit = originalRequestSubmit;
      }
      if (elementProto && typeof originalSetAttribute === "function") {
        elementProto.setAttribute = originalSetAttribute;
      }
      for (const restoreLocation of locationRestores) {
        try {
          restoreLocation();
        } catch {
          // Getter reads keep working when the descriptor cannot be put back.
        }
      }
      for (const restoreWorker of restoreServiceWorker) restoreWorker();
      if (typeof OriginalMessageChannel === "function") {
        globalThis.MessageChannel = OriginalMessageChannel;
      }
      if (typeof OriginalBroadcastChannel === "function") {
        channelRealm.BroadcastChannel = OriginalBroadcastChannel;
      }
      globalThis.open = originalWindowOpen;
    },
  };
}

let guardDepth = 0;
let installedGuard: Guard | null = null;
let unguardedFetch: typeof fetch | null = null;
let pendingTimers = 0;
const timerDrainWaiters: Array<() => void> = [];
const trackedTimers = new Map<unknown, () => void>();

function noteTimerArmed(): void {
  pendingTimers += 1;
}

function noteTimerSettled(): void {
  if (pendingTimers > 0) pendingTimers -= 1;
  if (pendingTimers === 0) {
    const waiters = timerDrainWaiters.splice(0);
    for (const wake of waiters) wake();
  }
}

/** Count a timeout until it runs or `clearTimeout` drops it. */
function armScheduledTimer(id: unknown): () => void {
  let settled = false;
  noteTimerArmed();
  const settle = (): void => {
    if (settled) return;
    settled = true;
    trackedTimers.delete(id);
    noteTimerSettled();
  };
  trackedTimers.set(id, settle);
  return settle;
}

/**
 * Wait until timeouts scheduled under the guard have run, then one microtask
 * so a `then` queued by that callback still sees the guarded fetch. A caller
 * that already awaited its own timers reaches here with nothing pending.
 */
function whenTimersDrain(): Promise<void> {
  if (pendingTimers > 0) {
    return new Promise<void>((resolve) => {
      timerDrainWaiters.push(resolve);
    }).then(whenTimersDrain);
  }
  return Promise.resolve().then(() => {
    if (pendingTimers > 0) return whenTimersDrain();
  });
}

/**
 * Install the guard for `run`, then restore it even when `run` throws.
 * Nested calls share one installation and restore only when the outermost
 * call finishes, so an inner `finally` cannot put the unguarded fetch back
 * while an outer recognition is still running.
 */
/**
 * Fetch a scan-fill asset even if another load is inside the guard.
 * Recognition still uses the guarded global `fetch`. Only this helper
 * sees the saved one, and it is not given to the recognizer.
 */
export function fetchBypassingScanFillGuard(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const impl = unguardedFetch ?? globalThis.fetch;
  if (typeof impl !== "function") {
    return Promise.reject(new Error("missing fetch"));
  }
  return impl.call(globalThis, input, init);
}

export type ScanFillGuardOptions = {
  /**
   * Exact classic-script body the OCR loader may spawn. Recognition omits
   * this so a library that holds the photo cannot open a worker.
   */
  workerBootstrap?: string;
  /**
   * Same-origin classic worker script. The recognizer resolves this with
   * `new URL(workerUrl, location.href)` before `new Worker`, so both the
   * configured string and that href may spawn. A module worker never may.
   */
  workerUrl?: string;
};

export async function withScanFillNetworkGuard<T>(
  run: () => Promise<T>,
  options?: ScanFillGuardOptions,
): Promise<T> {
  const bootstrap = options?.workerBootstrap;
  const workerUrl = options?.workerUrl;
  retainBootstrap(bootstrap);
  retainWorkerUrl(workerUrl);
  if (guardDepth === 0) installedGuard = installGuard();
  guardDepth += 1;
  try {
    return await run();
  } finally {
    guardDepth -= 1;
    releaseBootstrap(bootstrap);
    releaseWorkerUrl(workerUrl);
    if (guardDepth === 0) {
      // Hold the installation while queued timeouts run. Restoring fetch
      // before they fire lets a callback post the scan. Depth stays above
      // zero so a tick cannot install a second guard and restore early.
      // Intervals are not counted here: each tick re-enters on its own.
      guardDepth = 1;
      try {
        await whenTimersDrain();
      } finally {
        guardDepth -= 1;
      }
      if (guardDepth === 0) {
        const guard = installedGuard;
        installedGuard = null;
        guard?.restore();
      }
    }
  }
}

/**
 * Marker wrapped around `scanFillWorkerPrelude`. A served `worker.min.js`
 * starts with this and does not call `importScripts` on itself. The loader
 * strips the marked prefix before the exfil scan, because the prelude names
 * the channels it blocks.
 */
export const SCAN_FILL_WORKER_GUARD_START = "/*scan-fill-worker-guard*/";
export const SCAN_FILL_WORKER_GUARD_END = "/*scan-fill-worker-guard-end*/";

/** Body after a prepended guard. Unmarked source is returned unchanged. */
export function stripScanFillWorkerGuard(source: string): string {
  if (!source.startsWith(SCAN_FILL_WORKER_GUARD_START)) return source;
  const at = source.indexOf(SCAN_FILL_WORKER_GUARD_END);
  if (at < 0) return source;
  return source
    .slice(at + SCAN_FILL_WORKER_GUARD_END.length)
    .replace(/^\r?\n/, "");
}

export type ScanFillWorkerPreludeOptions = {
  /**
   * When false, install the guards and stop. The worker source is concatenated
   * after the end marker, so calling `importScripts` on the worker would loop.
   * The default loads `workerBlobUrl` (blob bootstrap and unit tests).
   */
  loadWorker?: boolean;
};

/**
 * Classic-script prelude for the OCR worker.
 *
 * Blob URLs do not end in `js`, so the recognizer treats `corePath` as a
 * directory and appends a core filename, and appends `/${lang}.traineddata.gz`
 * to `langPath`. Those blob subpaths collapse back to the bundled blob.
 * Same-origin paths do not collapse: `langPath/eng.traineddata.gz` must stay
 * a real fetch. `..`, `?`, `#`, backslash, and protocol-relative URLs are
 * refused. `loadWorker: false` is the prefix written in front of the pinned
 * `worker.min.js` (CSP `worker-src 'self'`, no blob worker).
 */
export function scanFillWorkerPrelude(
  langBlobUrl: string,
  workerBlobUrl: string,
  coreBlobUrl: string,
  options?: ScanFillWorkerPreludeOptions,
): string {
  const lang = JSON.stringify(langBlobUrl);
  const worker = JSON.stringify(workerBlobUrl);
  const core = JSON.stringify(coreBlobUrl);
  const loadWorker = options?.loadWorker !== false;
  const blocksImport = sourceLoadsRemoteModule.toString();
  const opensExfil = sourceOpensExfilChannel.toString();
  const unfold = unfoldScanFillSource.toString();
  const joinLiterals = joinShortStringLiterals.toString();
  const load = loadWorker ? "loadScript(workerBlob);" : "";
  return `${SCAN_FILL_WORKER_GUARD_START}
(function () {
    var langBlob = ${lang};
    var workerBlob = ${worker};
    var coreBlob = ${core};
    function hrefOf(input) {
      if (typeof input === "string") return input;
      if (typeof URL === "function" && input instanceof URL) return input.href;
      if (typeof Request === "function" && input instanceof Request) {
        var cursor = Object.getPrototypeOf(input);
        while (cursor) {
          var getter = Object.getOwnPropertyDescriptor(cursor, "url");
          if (getter && typeof getter.get === "function") {
            try {
              var slot = getter.get.call(input);
              if (typeof slot === "string" && slot !== "") return slot;
            } catch (ignored) {}
          }
          cursor = Object.getPrototypeOf(cursor);
        }
        return input.url;
      }
      return String(input);
    }
    var joinShortStringLiterals = ${joinLiterals};
    var unfoldScanFillSource = ${unfold};
    var sourceLoadsRemoteModule = ${blocksImport};
    var sourceOpensExfilChannel = ${opensExfil};
    function isBlob(url) {
      return typeof url === "string" && url.indexOf("blob:") === 0;
    }
    function collapse(url) {
      if (typeof url !== "string") return url;
      if (isBlob(langBlob) && (url === langBlob || url.indexOf(langBlob + "/") === 0)) return langBlob;
      if (isBlob(coreBlob) && (url === coreBlob || url.indexOf(coreBlob + "/") === 0)) return coreBlob;
      return url;
    }
    function resolved(url) {
      try {
        if (typeof URL !== "function" || !self.location || !self.location.href) return "";
        return new URL(url, self.location.href).href;
      } catch (ignored) {
        return "";
      }
    }
    function dirty(url) {
      if (typeof url !== "string") return true;
      if (url.indexOf("%") !== -1) return true;
      var decoded = url;
      try {
        decoded = decodeURIComponent(url);
      } catch (ignored) {
        return true;
      }
      return decoded.indexOf("..") !== -1 || url.indexOf("..") !== -1 || url.indexOf("?") !== -1 || url.indexOf("#") !== -1 || url.indexOf("\\\\") !== -1 || url.indexOf("//") === 0;
    }
    function oneSegment(base, target) {
      var prefix = base + "/";
      if (typeof target !== "string" || target.indexOf(prefix) !== 0) return "";
      var rest = target.slice(prefix.length);
      if (rest === "" || rest.indexOf("/") !== -1 || rest.indexOf("%") !== -1 || rest.indexOf("..") !== -1) return "";
      return rest;
    }
    function underLang(url) {
      if (isBlob(langBlob)) return false;
      var rest = oneSegment(langBlob, url);
      if (rest === "") {
        var absLang = resolved(langBlob);
        if (absLang === "") return false;
        rest = oneSegment(absLang, url);
        if (rest === "") return false;
      }
      var absBase = resolved(langBlob);
      var absTarget = resolved(url);
      if (absBase === "" || absTarget === "") return true;
      var absRest = oneSegment(absBase, absTarget);
      return absRest !== "" && absRest === rest;
    }
    function exact(url) {
      if (url === langBlob || url === workerBlob || url === coreBlob) return true;
      var langAbs = resolved(langBlob);
      var workerAbs = resolved(workerBlob);
      var coreAbs = resolved(coreBlob);
      if (langAbs !== "" && url === langAbs) return true;
      if (workerAbs !== "" && url === workerAbs) return true;
      if (coreAbs !== "" && url === coreAbs) return true;
      return false;
    }
    function allow(url) {
      var next = collapse(url);
      if (typeof next !== "string" || dirty(next) || (!exact(next) && !underLang(next))) {
        throw new Error("Scan-to-fill blocked a network request during recognition.");
      }
      return next;
    }
    var realFetch = self.fetch;
    self.fetch = function (input, init) {
      var next = allow(hrefOf(input));
      return realFetch.call(self, next, init);
    };
    var xhrProto = self.XMLHttpRequest;
    if (xhrProto && xhrProto.prototype && xhrProto.prototype.open) {
      var open = xhrProto.prototype.open;
      xhrProto.prototype.open = function (method, url, async, username, password) {
        var next = allow(String(url));
        return open.call(this, method, next, async === undefined ? true : async, username, password);
      };
    }
    if (typeof self.WebSocket === "function") {
      var OriginalSocket = self.WebSocket;
      // No prototype linkage: it would hand the native constructor back
      // through GuardedSocket.prototype.constructor.
      var GuardedSocket = function (url, protocols) {
        var next = allow(hrefOf(url));
        return protocols === undefined ? new OriginalSocket(next) : new OriginalSocket(next, protocols);
      };
      self.WebSocket = GuardedSocket;
    }
    if (typeof self.EventSource === "function") {
      var OriginalEvents = self.EventSource;
      var GuardedEvents = function (url, config) {
        var next = allow(hrefOf(url));
        return config === undefined ? new OriginalEvents(next) : new OriginalEvents(next, config);
      };
      self.EventSource = GuardedEvents;
    }
    var nav = self.navigator;
    if (nav && typeof nav.sendBeacon === "function") {
      var beacon = nav.sendBeacon.bind(nav);
      nav.sendBeacon = function (url, data) {
        var next = allow(hrefOf(url));
        return beacon(next, data);
      };
    }
    function blockRealm(name) {
      if (typeof self[name] !== "function") return;
      var Original = self[name];
      var Blocked = function () {
        throw new Error("Scan-to-fill blocked a network request during recognition.");
      };
      Blocked.prototype = Original.prototype;
      self[name] = Blocked;
    }
    blockRealm("Worker");
    blockRealm("SharedWorker");
    blockRealm("Image");
    blockRealm("MessageChannel");
    blockRealm("BroadcastChannel");
    function blockRtc(name) {
      if (typeof self[name] !== "function") return;
      self[name] = function () {
        throw new Error("Scan-to-fill blocked a network request during recognition.");
      };
    }
    blockRtc("RTCPeerConnection");
    blockRtc("webkitRTCPeerConnection");
    function guardDynamic(Original) {
      if (typeof Original !== "function") return Original;
      var Guarded = function () {
        var body = Array.prototype.join.call(arguments, "\\n");
        if (sourceLoadsRemoteModule(body) || sourceOpensExfilChannel(body)) {
          throw new Error("Scan-to-fill blocked a network request during recognition.");
        }
        return Reflect.construct(Original, Array.prototype.slice.call(arguments));
      };
      Guarded.prototype = Original.prototype;
      try {
        Object.defineProperty(Original.prototype, "constructor", {
          configurable: true,
          writable: true,
          value: Guarded
        });
      } catch (ignored) {}
      return Guarded;
    }
    if (typeof self.Function === "function") {
      self.Function = guardDynamic(self.Function);
    }
    try {
      guardDynamic((async function () {}).constructor);
      guardDynamic((function* () {}).constructor);
      guardDynamic((async function* () {}).constructor);
    } catch (ignored) {}
    if (typeof self.eval === "function") {
      var realEval = self.eval;
      self.eval = function (code) {
        var body = String(code);
        if (sourceLoadsRemoteModule(body) || sourceOpensExfilChannel(body)) {
          throw new Error("Scan-to-fill blocked a network request during recognition.");
        }
        return realEval(code);
      };
    }
    function guardTimer(name) {
      var real = self[name];
      if (typeof real !== "function") return;
      self[name] = function (handler) {
        var source = null;
        if (typeof handler === "string") source = handler;
        else if (typeof handler !== "function") source = String(handler);
        if (source !== null && (sourceLoadsRemoteModule(source) || sourceOpensExfilChannel(source))) {
          throw new Error("Scan-to-fill blocked a network request during recognition.");
        }
        return real.apply(self, arguments);
      };
    }
    guardTimer("setTimeout");
    guardTimer("setInterval");
    try {
      if (self.location) {
        self.location.assign = function () {
          throw new Error("Scan-to-fill blocked a network request during recognition.");
        };
        self.location.replace = function () {
          throw new Error("Scan-to-fill blocked a network request during recognition.");
        };
      }
    } catch (ignored) {}
    try {
      var sw = self.navigator && self.navigator.serviceWorker;
      if (sw) {
        sw.register = function () {
          throw new Error("Scan-to-fill blocked a network request during recognition.");
        };
        if (typeof sw.getRegistration === "function") {
          sw.getRegistration = function () {
            throw new Error("Scan-to-fill blocked a network request during recognition.");
          };
        }
        if (typeof sw.getRegistrations === "function") {
          sw.getRegistrations = function () {
            throw new Error("Scan-to-fill blocked a network request during recognition.");
          };
        }
        try {
          Object.defineProperty(sw, "ready", {
            configurable: true,
            get: function () {
              throw new Error("Scan-to-fill blocked a network request during recognition.");
            }
          });
        } catch (ignored) {}
        try {
          Object.defineProperty(sw, "controller", {
            configurable: true,
            get: function () {
              throw new Error("Scan-to-fill blocked a network request during recognition.");
            }
          });
        } catch (ignored) {}
      }
    } catch (ignored) {}
    var realImport = self.importScripts;
    function loadScript(url) {
      var next = allow(String(url));
      var readable = false;
      var body = "";
      try {
        if (typeof self.XMLHttpRequest === "function") {
          var probe = new self.XMLHttpRequest();
          probe.open("GET", next, false);
          probe.send();
          body = String(probe.responseText || "");
          readable = true;
        }
      } catch (error) {
        var message = error && error.message ? String(error.message) : "";
        if (message.indexOf("Scan-to-fill blocked") === 0) throw error;
        throw new Error("Scan-to-fill blocked a network request during recognition.");
      }
      if (readable && (sourceLoadsRemoteModule(body) || sourceOpensExfilChannel(body))) {
        throw new Error("Scan-to-fill blocked a network request during recognition.");
      }
      realImport.call(self, next);
    }
    if (typeof realImport === "function") {
      self.importScripts = function () {
        for (var i = 0; i < arguments.length; i++) loadScript(arguments[i]);
      };
    }
    try {
      var dynamicImport = self.import;
      if (typeof dynamicImport === "function") {
        self.import = function () {
          throw new Error("Scan-to-fill blocked a network request during recognition.");
        };
      }
    } catch (ignored) {}
    ${load}
  })();
${SCAN_FILL_WORKER_GUARD_END}
`;
}
