/**
 * WASM lane provider: allocates the DOM-level driver whose entire network
 * is virtualized through a user-controlled relay. The driver itself is
 * host-agnostic TypeScript (Node, browser tab, or WASM host); this
 * provider only binds it to a relay endpoint and session.
 */

import { randomUUID } from "node:crypto";
import { deployAnonymousCloudflareRelay } from "./cloudflare-anon-relay.js";
import {
  type AllocatedSandbox,
  type SandboxAllocationRequest,
  type SandboxProvider,
  type SandboxProviderId,
  allowedDomainsFor,
} from "./types.js";
import { type VirtualFetch, virtualFetchOverHttp } from "./vnet.js";
import { WasmDomDriver } from "./wasm-dom-driver.js";

/** A per-run anonymously deployed relay (no account, no claim). */
export interface AnonymousRelayDeployment {
  relayUrl: string;
  relayToken: string;
  close(): Promise<void>;
}

export interface WasmRelayProviderOptions {
  /** Base URL of the virtual-network relay. */
  relayUrl?: string;
  relayToken?: string;
  /** Inject a virtual fetch directly (tests, in-process relay). */
  virtualFetch?: VirtualFetch;
  /**
   * With no relay configured, deploy an anonymous Cloudflare relay
   * per allocation (temporary account, no signup, no claim).
   */
  anonymousCloudflare?: boolean;
  /**
   * With no relay configured, deploy an anonymous relay per
   * allocation on the named vendor (temporary project/account, no
   * signup, no claim).
   */
  anonymousRelay?: "cloudflare" | "vercel";
  /** Readiness poll budget forwarded to the anonymous deploy. */
  readyTimeoutMs?: number;
  /** Maximum time to wait for the relay to confirm a session close. */
  relayCloseTimeoutMs?: number;
  /** Relay deployment seam (tests); defaults to the anonymous deploy. */
  deployRelay?: () => Promise<AnonymousRelayDeployment>;
}

const DEFAULT_RELAY_CLOSE_TIMEOUT_MS = 5_000;

/**
 * Ask the relay to forget a session, waiting at most `timeoutMs`: a relay
 * that never answers must not hold up the teardown that follows it, and
 * the unanswered request is abandoned rather than left holding a socket.
 * The timeout is what surfaces, whatever the relay client does when its
 * request is aborted.
 */
async function closeRelaySession(
  virtualFetch: VirtualFetch,
  sessionId: string,
  timeoutMs: number,
): Promise<void> {
  if (!virtualFetch.closeSession) return;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      virtualFetch.closeSession(sessionId, controller.signal),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          const timeout = new Error(
            "virtual network relay did not confirm the session close",
          );
          // Settle before aborting: a close promise its abort listener
          // rejects at once would otherwise win this race instead.
          reject(timeout);
          controller.abort(timeout);
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function deployAnonymousRelay(
  options: WasmRelayProviderOptions,
  vendor: "cloudflare" | "vercel",
): Promise<AnonymousRelayDeployment> {
  if (options.deployRelay) return options.deployRelay();
  const deployOptions =
    options.readyTimeoutMs !== undefined
      ? { readyTimeoutMs: options.readyTimeoutMs }
      : {};
  if (vendor === "vercel")
    return (await import("./vercel-anon-relay.js")).deployAnonymousVercelRelay(
      deployOptions,
    );
  return deployAnonymousCloudflareRelay(deployOptions);
}

export class WasmRelayProvider implements SandboxProvider {
  readonly id: SandboxProviderId = "wasm-relay";

  constructor(private readonly options: WasmRelayProviderOptions = {}) {
    if (
      options.relayCloseTimeoutMs !== undefined &&
      (!Number.isInteger(options.relayCloseTimeoutMs) ||
        options.relayCloseTimeoutMs < 1 ||
        options.relayCloseTimeoutMs > 30_000)
    )
      throw new Error("wasm-relay: invalid relay close timeout");
  }

  async allocate(request: SandboxAllocationRequest): Promise<AllocatedSandbox> {
    const { url, allowedDomains } = allowedDomainsFor(request);
    const session = request.session ?? `wasm-${randomUUID()}`;
    let deployed: AnonymousRelayDeployment | undefined;
    let deployedFetch: ReturnType<typeof virtualFetchOverHttp> | undefined;
    let virtualFetch = this.options.virtualFetch;
    if (!virtualFetch) {
      let relayUrl = this.options.relayUrl;
      let relayToken = this.options.relayToken;
      const anonymousVendor =
        this.options.anonymousRelay ??
        (this.options.anonymousCloudflare ? "cloudflare" : undefined);
      if ((!relayUrl || !relayToken) && anonymousVendor) {
        deployed = await deployAnonymousRelay(this.options, anonymousVendor);
        relayUrl = deployed.relayUrl;
        relayToken = deployed.relayToken;
      }
      if (!relayUrl || !relayToken) {
        await deployed?.close().catch(() => {});
        throw new Error(
          "wasm-relay provider needs a relay URL and token (or an injected virtual fetch)",
        );
      }
      try {
        const httpFetch = virtualFetchOverHttp(relayUrl, relayToken);
        if (deployed) deployedFetch = httpFetch;
        virtualFetch = httpFetch;
      } catch (error) {
        await deployed?.close().catch(() => {});
        throw error;
      }
    }
    const allowedOrigins = [
      ...new Set([
        url.origin,
        ...allowedDomains
          .filter((domain) => domain !== url.hostname)
          .map((domain) => `https://${domain}`),
      ]),
    ];
    const boundFetch = virtualFetch;
    const browser = new WasmDomDriver({
      virtualFetch: (input) => boundFetch({ ...input, allowedOrigins }),
      sessionId: session,
      allowedDomains,
    });
    return {
      provider: this.id,
      session,
      browser,
      allowedDomains,
      close: async () => {
        try {
          await browser.close();
        } finally {
          try {
            // Every relay is asked to forget the session. A per-run
            // deployment is deleted right below, which supersedes that
            // session, so its close is best-effort and bounded; only an
            // externally managed relay's failure must surface.
            const closed = closeRelaySession(
              boundFetch,
              session,
              this.options.relayCloseTimeoutMs ??
                DEFAULT_RELAY_CLOSE_TIMEOUT_MS,
            );
            if (deployed) await closed.catch(() => {});
            else await closed;
          } finally {
            // Forget the client-carried jar whatever the relay answered.
            deployedFetch?.discardSession(session);
            await deployed?.close().catch(() => {});
          }
        }
      },
    };
  }
}
