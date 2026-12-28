import {
  type NetworkPolicy,
  installNetwork,
  observeNative,
  observeNetwork,
  workerOperations,
} from "./network-transport.js";

// The single build-time composition point for Pages and its network workers.
// No remote proxy, telemetry export or automatic replay is enabled by default.
const policy: NetworkPolicy = { middleware: [observeNetwork], observeNative };

export const serviceWorkerNetwork = workerOperations(policy);

if (
  "fetch" in globalThis &&
  ("window" in globalThis || "importScripts" in globalThis)
) {
  installNetwork(globalThis, policy);
}
