/**
 * The CDP network boundary: which destinations a driven browser may
 * reach, and the pre-script lockdown for channels the Fetch domain
 * cannot intercept (WebSocket handshakes, WebRTC, WebTransport).
 */

import { z } from "zod";
import type { CdpConnection, CdpJsonValue } from "./cdp-connection.js";

const pausedRequestSchema = z.object({
  requestId: z.string(),
  request: z.object({ url: z.string() }),
});

/**
 * Which requests may leave the browser. Network schemes are limited
 * to approved hostnames; inert local schemes carry no destination.
 */
export function isAllowedCdpRequest(
  value: string,
  allowedDomains: readonly string[],
): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (
    url.protocol === "data:" ||
    url.protocol === "blob:" ||
    url.protocol === "about:"
  )
    return true;
  if (
    url.protocol !== "https:" &&
    url.protocol !== "http:" &&
    url.protocol !== "wss:" &&
    url.protocol !== "ws:"
  )
    return false;
  return allowedDomains.includes(url.hostname);
}

/**
 * JSON text safe to splice into a page script.
 *
 * `JSON.stringify` leaves `<` raw, so a value can close a surrounding
 * script element.
 */
export function embedJsonInPageScript(
  value: string | readonly string[],
): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

/**
 * Injected before any page or worker script runs: the Fetch domain
 * does not intercept WebSocket handshakes, WebRTC or WebTransport.
 * WebSocket and EventSource are bound to the same hostname allowlist;
 * WebRTC, which has no hostname to check, and the rest are refused.
 */
export function cdpLockdownScript(allowedDomains: readonly string[]): string {
  return `(() => {
    const allowed = new Set(${embedJsonInPageScript([...allowedDomains])});
    // Validate once and hand the native constructor only the
    // resulting string, so a stateful toString() cannot return an
    // approved URL for the check and another for construction.
    const validated = (raw) => {
      let url;
      try { url = new URL(String(raw), globalThis.location?.href ?? "https://invalid/"); }
      catch { throw new Error("opensesame: destination blocked"); }
      if (!allowed.has(url.hostname)) throw new Error("opensesame: destination blocked");
      return url.href;
    };
    const seal = (name, value) => {
      try { Object.defineProperty(globalThis, name, { value, writable: false, configurable: false }); }
      catch { globalThis[name] = value; }
    };
    // Every road back to the native constructor leads to the checked
    // one: instance.constructor, and the native prototype's own.
    const own = (proto, value) =>
      Object.defineProperty(proto, "constructor", { value, writable: false, configurable: false });
    const bind = (name, statics) => {
      const Native = globalThis[name];
      if (!Native) return;
      const Patched = function (url, options) {
        const target = validated(url);
        const instance = options === undefined ? new Native(target) : new Native(target, options);
        Object.setPrototypeOf(instance, Patched.prototype);
        return instance;
      };
      Patched.prototype = Object.create(Native.prototype);
      own(Patched.prototype, Patched);
      own(Native.prototype, Patched);
      Object.assign(Patched, statics);
      seal(name, Patched);
    };
    bind("WebSocket", { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
    bind("EventSource", { CONNECTING: 0, OPEN: 1, CLOSED: 2 });
    // Two names can share one constructor, which is locked only once.
    const refused = new Map();
    for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection", "WebTransport", "WebSocketStream"]) {
      const Native = globalThis[name];
      if (!Native) continue;
      if (!refused.has(Native)) {
        const Refused = function () { throw new Error("opensesame: " + name + " blocked"); };
        own(Native.prototype, Refused);
        refused.set(Native, Refused);
      }
      seal(name, refused.get(Native));
    }
  })();`;
}
export async function installCdpSessionBoundary(
  connection: CdpConnection,
  sessionId: string,
  allowedDomains: readonly string[],
): Promise<boolean> {
  connection.on(
    "Fetch.requestPaused",
    (params) => {
      void handlePausedRequest(connection, sessionId, allowedDomains, params);
    },
    sessionId,
  );
  try {
    await connection.call(
      "Fetch.enable",
      { patterns: [{ urlPattern: "*", requestStage: "Request" }] },
      sessionId,
    );
  } catch {
    return false;
  }
  const lockdown = cdpLockdownScript(allowedDomains);
  try {
    await connection.call(
      "Page.addScriptToEvaluateOnNewDocument",
      { source: lockdown },
      sessionId,
    );
  } catch {
    // Worker targets have no Page domain; while still paused at
    // start, evaluate the lockdown in the worker global instead.
    try {
      await connection.call(
        "Runtime.evaluate",
        { expression: lockdown },
        sessionId,
      );
    } catch {
      return false;
    }
  }
  return true;
}

async function handlePausedRequest(
  connection: CdpConnection,
  sessionId: string,
  allowedDomains: readonly string[],
  params: CdpJsonValue | undefined,
): Promise<void> {
  const parsed = pausedRequestSchema.safeParse(params);
  if (!parsed.success) return;
  const { requestId, request } = parsed.data;
  try {
    if (isAllowedCdpRequest(request.url, allowedDomains))
      await connection.call("Fetch.continueRequest", { requestId }, sessionId);
    else
      await connection.call(
        "Fetch.failRequest",
        { requestId, errorReason: "BlockedByClient" },
        sessionId,
      );
  } catch {
    // The target may already be gone; a paused request dies with it.
  }
}
