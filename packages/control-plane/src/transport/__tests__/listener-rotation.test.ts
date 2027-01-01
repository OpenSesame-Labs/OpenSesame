import { writeFileSync } from "node:fs";
import { IncomingMessage } from "node:http";
import net from "node:net";
import { join } from "node:path";
import tls from "node:tls";
import {
  type Issued,
  createDisposablePki,
  writeBindings,
} from "@opensesame/testing/pki";
import { describe, expect, it } from "vitest";
import { loadTransportMaterial } from "../config.js";
import { createTransportListener, peerOf } from "../listener.js";
import { identityMtlsTransport } from "../oauth-transport.js";
import {
  adoptRequestEvidence,
  bindingPeerOf,
  requestEvidenceOf,
} from "../request-evidence.js";
import {
  type BootOptions,
  clientCert,
  ingressBinding,
  listenerConfig,
  mappingBindings,
} from "./server-helpers.js";
import {
  type TlsRequestOptions,
  pinnedAgent,
  rawHandshake,
  tlsRequest,
} from "./tls-client.js";

const purpose = "identity_mapping_client";
const operation = "principals.mapping.resolve";

function rotation(options: BootOptions) {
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
  const start = async (identity: Issued) => {
    const { port } = await listener.start();
    const send = async (
      client?: Issued,
      agent?: ReturnType<typeof pinnedAgent>,
    ) => {
      const options: TlsRequestOptions = { port, ca, identity, path: "/" };
      if (client) options.headers = { "client-cert": clientCert(client) };
      if (agent) options.agent = agent;
      await tlsRequest(options);
      const request = dispatched.pop();
      if (!request) throw new Error("request was not dispatched");
      return request;
    };
    return { port, send };
  };
  return { listener, config, start };
}

describe("identity trust rotation", () => {
  it("revokes cached socket and replay evidence, including pending handshakes, when the client CA changes", async () => {
    const pki = createDisposablePki();
    const server = pki.issueServer("identity");
    const oldClient = pki.issueClient("old", { dns: ["host.example"] });
    const newCa = pki.otherCa();
    const newClient = newCa.issueClient("new", { dns: ["host.example"] });
    const bindingsFile = writeBindings(pki, mappingBindings("host.example"));
    const { listener, config, start } = rotation({
      pki,
      server,
      policy: "mtls_required",
      serviceBindingsFile: bindingsFile,
    });
    const agent = pinnedAgent(pki.caCertPem, oldClient);
    try {
      const { port, send } = await start(oldClient);
      const request = await send(undefined, agent);
      const saved = requestEvidenceOf(request);
      // Evidence lookup accepts an opaque carrier only when it is an IncomingMessage.
      const carrier = new net.Socket();
      carrier.unref();
      const replay = new IncomingMessage(carrier);
      adoptRequestEvidence(replay, request);
      const oauth = identityMtlsTransport({
        listener: config,
        mappingAuth: "mtls",
        mappingAuthExplicit: true,
      });
      expect(peerOf(request.socket)).toBeDefined();
      expect(oauth?.peerOf(request.socket)).toBeDefined();
      expect(bindingPeerOf(replay)).toBeDefined();
      expect(saved?.admit(purpose, operation).ok).toBe(true);

      // The server has accepted TCP but the client has not begun TLS yet.
      const accepted = new Promise<void>((resolve) =>
        listener.server.once("connection", () => resolve()),
      );
      const pending = net.connect(port, "127.0.0.1");
      await accepted;
      const pendingClosed = new Promise<void>((resolve) =>
        pending.once("close", () => resolve()),
      );
      writeFileSync(pki.caCertPath, newCa.caCertPem);
      expect(await listener.restartTransport()).toEqual({
        credentialGeneration: 2,
        trustGeneration: 2,
      });
      await pendingClosed;

      expect(peerOf(request.socket)).toBeUndefined();
      expect(oauth?.peerOf(request.socket)).toBeUndefined();
      expect(saved?.peer).toBeUndefined();
      expect(saved?.admit(purpose, operation)).toEqual({
        ok: false,
        code: "evidence_expired",
      });
      expect(bindingPeerOf(replay)).toBeUndefined();
      expect(requestEvidenceOf(replay)?.admit(purpose, operation).ok).toBe(
        false,
      );
      expect(
        (await rawHandshake({ port, ca: pki.caCertPem, identity: oldClient }))
          .kind,
      ).not.toBe("http");
      expect(
        (await rawHandshake({ port, ca: pki.caCertPem, identity: newClient }))
          .kind,
      ).toBe("http");
    } finally {
      agent.destroy();
      await listener.close();
      pki.cleanup();
    }
  });

  it("rechecks bindings on a new connection after a binding change", async () => {
    const pki = createDisposablePki();
    const server = pki.issueServer("identity");
    const client = pki.issueClient("client", { dns: ["host.example"] });
    const bindingsFile = writeBindings(pki, mappingBindings("host.example"));
    const { listener, start } = rotation({
      pki,
      server,
      policy: "mtls_required",
      serviceBindingsFile: bindingsFile,
    });
    const agent = pinnedAgent(pki.caCertPem, client);
    try {
      const { send } = await start(client);
      const request = await send(undefined, agent);
      const prior = requestEvidenceOf(request);
      expect(prior?.admit(purpose, operation).ok).toBe(true);
      writeFileSync(
        bindingsFile,
        JSON.stringify({ revision: 2, bindings: [] }),
      );
      expect((await listener.restartTransport()).trustGeneration).toBe(2);
      expect(prior?.admit(purpose, operation).ok).toBe(false);
      const current = await send();
      expect(requestEvidenceOf(current)?.admit(purpose, operation)).toEqual({
        ok: false,
        code: "peer_not_bound",
      });
    } finally {
      agent.destroy();
      await listener.close();
      pki.cleanup();
    }
  });

  it("invalidates forwarded evidence when originating trust changes", async () => {
    const pki = createDisposablePki();
    const server = pki.issueServer("identity");
    const ingress = pki.issueClient("edge", { dns: ["edge.example"] });
    const oldCa = pki.otherCa();
    const newCa = pki.otherCa();
    const oldClient = oldCa.issueClient("old-user", { dns: ["user.example"] });
    const newClient = newCa.issueClient("new-user", { dns: ["user.example"] });
    const trustFile = join(pki.dir, "origin-trust.pem");
    writeFileSync(trustFile, oldCa.caCertPem);
    const bindingsFile = writeBindings(pki, {
      revision: 1,
      bindings: [
        ingressBinding("edge.example"),
        ...["edge.example", "user.example"].map((dns) => {
          // SAFETY: mappingBindings returns the checked host-mapping fixture, and the first binding is the entry this test copies.
          const set = mappingBindings(dns);
          return { ...set.bindings[0], id: `mapping-${dns.split(".")[0]}` };
        }),
      ],
    });
    const { listener, start } = rotation({
      pki,
      server,
      policy: "trusted_ingress",
      serviceBindingsFile: bindingsFile,
      ingressOriginatingTrustFile: trustFile,
    });
    const agent = pinnedAgent(pki.caCertPem, ingress);
    try {
      const { send } = await start(ingress);
      const prior = await send(oldClient, agent);
      expect(bindingPeerOf(prior)?.leafThumbprintSha256()).toBe(
        oldClient.thumbHex,
      );
      expect(requestEvidenceOf(prior)?.admit(purpose, operation).ok).toBe(true);
      writeFileSync(trustFile, newCa.caCertPem);
      expect((await listener.restartTransport()).trustGeneration).toBe(2);
      expect(bindingPeerOf(prior)).toBeUndefined();
      const expired = await send(oldClient);
      expect(bindingPeerOf(expired)).toBeUndefined();
      expect(requestEvidenceOf(expired)?.admit(purpose, operation)).toEqual({
        ok: false,
        code: "forwarded_evidence_unverified",
      });
      const current = await send(newClient);
      expect(bindingPeerOf(current)?.leafThumbprintSha256()).toBe(
        newClient.thumbHex,
      );
      expect(requestEvidenceOf(current)?.admit(purpose, operation).ok).toBe(
        true,
      );
      expect(
        requestEvidenceOf(await send())?.admit(purpose, operation),
      ).toEqual({
        ok: false,
        code: "peer_not_bound",
      });
    } finally {
      agent.destroy();
      await listener.close();
      pki.cleanup();
    }
  });

  it("retains TLS protocol and session restrictions after a credential-only reload", async () => {
    const pki = createDisposablePki();
    const server = pki.issueServer("identity");
    const client = pki.issueClient("client");
    const { listener } = rotation({ pki, server, policy: "mtls_required" });
    try {
      const { port } = await listener.start();
      expect(await listener.restartTransport()).toEqual({
        credentialGeneration: 2,
        trustGeneration: 1,
      });
      const tls12Accepted = await new Promise<boolean>((resolve) => {
        const socket = tls.connect({
          host: "127.0.0.1",
          port,
          ca: pki.caCertPem,
          cert: client.certPem,
          key: client.keyPem,
          minVersion: "TLSv1.2",
          maxVersion: "TLSv1.2",
        });
        socket.once("secureConnect", () => {
          socket.destroy();
          resolve(true);
        });
        socket.once("error", () => {
          socket.destroy();
          resolve(false);
        });
      });
      expect(tls12Accepted).toBe(false);
      const handshake = { port, ca: pki.caCertPem, identity: client };
      const first = await rawHandshake(handshake);
      expect(first.kind).toBe("http");
      if (first.kind !== "http") throw new Error("handshake failed");
      expect(first.session).toBeDefined();
      const second = await rawHandshake(
        first.session === undefined
          ? handshake
          : { ...handshake, session: first.session },
      );
      expect(second.kind).toBe("http");
      if (second.kind === "http") expect(second.reused).toBe(false);
    } finally {
      await listener.close();
      pki.cleanup();
    }
  });
});
