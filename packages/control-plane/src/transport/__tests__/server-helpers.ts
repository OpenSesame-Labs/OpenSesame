import type { IncomingMessage } from "node:http";
import type { DisposablePki, Issued } from "@opensesame/testing/pki";
import { onFreePort } from "../../__tests__/free-port.js";
import type { StartedControlPlane } from "../../server.js";
/** Boot a real control-plane with the optional TLS listener for transport tests. */
import type { TransportConfig, TransportListenerConfig } from "../config.js";
import { loadTransportMaterial } from "../config.js";
import { createTransportListener } from "../listener.js";
import {
  type TlsRequestOptions,
  pinnedAgent,
  tlsRequest,
} from "./tls-client.js";

export interface BootOptions {
  pki: DisposablePki;
  server: Issued;
  policy: TransportListenerConfig["policy"];
  mappingAuth?: TransportConfig["mappingAuth"];
  serviceBindingsFile?: string;
  ingressOriginatingTrustFile?: string;
}

export function listenerConfig(options: BootOptions): TransportListenerConfig {
  return {
    host: "127.0.0.1",
    port: 0,
    policy: options.policy,
    certFile: options.server.certPath,
    keyFile: options.server.keyPath,
    clientCaFile: options.pki.caCertPath,
    minVersion: "tls13",
    trustProfile: "client_ca",
    ...(options.serviceBindingsFile
      ? { serviceBindingsFile: options.serviceBindingsFile }
      : undefined),
    ...(options.ingressOriginatingTrustFile
      ? { ingressOriginatingTrustFile: options.ingressOriginatingTrustFile }
      : undefined),
  };
}

export async function bootWithTls(
  options: BootOptions,
): Promise<StartedControlPlane & { tlsPort: number }> {
  const { startServer } = await import("../../server.js");
  const listener = listenerConfig(options);
  const started = await onFreePort((port) =>
    startServer({
      config: {
        host: "127.0.0.1",
        port,
        publicUrl: `http://127.0.0.1:${port}`,
        issuer: `http://127.0.0.1:${port}`,
        transport: {
          listener,
          mappingAuth: options.mappingAuth ?? "shared_secret",
          mappingAuthExplicit: true,
        },
      },
    }),
  );
  const tlsPort = started.transport?.port;
  if (tlsPort === undefined) throw new Error("TLS listener did not start");
  return { ...started, tlsPort };
}

/**
 * Tear a started plane down. Tolerates never having started: a `beforeAll`
 * that threw leaves this undefined, and reporting a `TypeError` from the
 * teardown buries the error that actually failed the suite.
 */
export async function shutdown(
  started: StartedControlPlane | undefined,
): Promise<void> {
  if (!started) return;
  await started.transport?.close();
  await new Promise<void>((resolve) => started.server.close(() => resolve()));
}

/** The mapping binding for a Host presenting `dns`. */
export function mappingBindings(dns: string) {
  return {
    revision: 1,
    bindings: [
      {
        id: "host-mapping",
        revision: 1,
        enabled: true,
        revoked: false,
        scope: "deployment",
        trust_profile: { name: "client_ca" },
        peer: { dns_name: dns },
        service_principal: "svc_host",
        purpose: "identity_mapping_client",
        allowed_operations: ["principals.mapping.resolve"],
        allowed_audiences: [],
        not_after: null,
        denied_thumbprints: [],
      },
    ],
  };
}

export function ingressBinding(dns: string) {
  return {
    ...mappingBindings(dns).bindings[0],
    id: "edge",
    service_principal: "svc_edge",
    purpose: "trusted_ingress",
    allowed_operations: ["ingress.forward"],
  };
}

export const clientCert = (leaf: Issued) =>
  `:${leaf.cert.raw.toString("base64")}:`;

export function rotation(options: BootOptions) {
  const config = listenerConfig(options);
  const dispatched: IncomingMessage[] = [];
  const listener = createTransportListener({
    config,
    material: loadTransportMaterial(config),
    dispatch(req, res) {
      dispatched.push(req);
      res.end("ok");
    },
  });
  const ca = options.pki.caCertPem;
  async function start(
    identity: Issued,
    cleanup: (finish: () => void | Promise<void>) => void,
  ) {
    cleanup(() => listener.close());
    const { port } = await listener.start();
    const agent = pinnedAgent(ca, identity);
    async function send(client?: Issued, pooled = false) {
      const request: TlsRequestOptions = { port, ca, identity, path: "/" };
      if (client) request.headers = { "client-cert": clientCert(client) };
      if (pooled) request.agent = agent;
      await tlsRequest(request);
      const captured = dispatched.pop();
      if (!captured) throw new Error("request was not dispatched");
      return captured;
    }
    cleanup(() => agent.destroy());
    return { port, send, pooled: (client?: Issued) => send(client, true) };
  }
  return { listener, config, start };
}
