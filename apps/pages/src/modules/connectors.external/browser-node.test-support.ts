import type { TailscaleBrowserNode } from "@opensesame/app-core/lib/tailscale/browser-node-port.js";

/** Each route owns its capture spy and the lifetime that invalidates it. */
export function connectedBrowserNode(
  captureNativeHTTP: TailscaleBrowserNode["captureNativeHTTP"],
  lifetime: AbortController,
  {
    hostname,
    controlURL = "https://controlplane.tailscale.com",
    address = "100.64.0.3",
    peerError = "No peer fixture",
  }: {
    hostname: string;
    controlURL?: string;
    address?: string;
    peerError?: string;
  },
): TailscaleBrowserNode {
  return {
    captureNativeHTTP,
    snapshot: () => ({
      status: "connected",
      hostname,
      controlURL,
      authURL: "",
      addresses: [address],
      peerCount: 1,
      failure: "",
    }),
    subscribe: () => () => {},
    start: async () => {},
    stop: () => lifetime.abort(),
    forget: async () => {},
    login() {},
    get: async () => {
      throw new Error(peerError);
    },
  };
}
