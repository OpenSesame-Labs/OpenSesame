import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { IncomingMessage } from "node:http";
import net from "node:net";
import { join } from "node:path";
import { createDisposablePki, writeBindings } from "@opensesame/testing/pki";
import { describe, expect, it, onTestFinished } from "vitest";
import { peerOf } from "../listener.js";
import { identityMtlsTransport } from "../oauth-transport.js";
import {
  adoptRequestEvidence,
  bindingPeerOf,
  requestEvidenceOf,
} from "../request-evidence.js";
import { ingressBinding, mappingBindings, rotation } from "./server-helpers.js";
import { acceptsTls12, rawHandshake } from "./tls-client.js";

const purpose = "identity_mapping_client";
const operation = "principals.mapping.resolve";

function fixture() {
  const pki = createDisposablePki();
  onTestFinished(() => pki.cleanup());
  const server = pki.issueServer("identity");
  const mapped = () => {
    const bindingsFile = writeBindings(pki, mappingBindings("host.example"));
    const options = { pki, server, serviceBindingsFile: bindingsFile };
    return {
      bindingsFile,
      ...rotation({ ...options, policy: "mtls_required" }),
    };
  };
  return { pki, server, mapped };
}

const admission = (request: IncomingMessage) =>
  requestEvidenceOf(request)?.admit(purpose, operation);

describe("identity trust rotation", () => {
  it("revokes cached socket and replay evidence, including pending handshakes, when the client CA changes", async () => {
    const { pki, mapped } = fixture();
    const oldClient = pki.issueClient("old", { dns: ["host.example"] });
    const newCa = pki.otherCa();
    const newClient = newCa.issueClient("new", { dns: ["host.example"] });
    const { listener, config, start } = mapped();
    const { port, pooled } = await start(oldClient, onTestFinished);
    const request = await pooled();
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
    const accepted = once(listener.server, "connection");
    const pending = net.connect(port, "127.0.0.1");
    await accepted;
    const pendingClosed = once(pending, "close");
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
    expect(admission(replay)?.ok).toBe(false);
    const handshake = (identity: typeof oldClient) =>
      rawHandshake({ port, ca: pki.caCertPem, identity });
    expect((await handshake(oldClient)).kind).not.toBe("http");
    expect((await handshake(newClient)).kind).toBe("http");
  });

  it("rechecks bindings on a new connection after a binding change", async () => {
    const { pki, mapped } = fixture();
    const client = pki.issueClient("client", { dns: ["host.example"] });
    const { listener, start, bindingsFile } = mapped();
    const { send, pooled } = await start(client, onTestFinished);
    const request = await pooled();
    const prior = requestEvidenceOf(request);
    expect(prior?.admit(purpose, operation).ok).toBe(true);
    writeFileSync(bindingsFile, JSON.stringify({ revision: 2, bindings: [] }));
    expect((await listener.restartTransport()).trustGeneration).toBe(2);
    expect(prior?.admit(purpose, operation).ok).toBe(false);
    const current = await send();
    expect(admission(current)).toEqual({ ok: false, code: "peer_not_bound" });
  });

  it("invalidates forwarded evidence when originating trust changes", async () => {
    const { pki, server } = fixture();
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
    const { send, pooled } = await start(ingress, onTestFinished);
    const prior = await pooled(oldClient);
    expect(bindingPeerOf(prior)?.leafThumbprintSha256()).toBe(
      oldClient.thumbHex,
    );
    expect(admission(prior)?.ok).toBe(true);
    writeFileSync(trustFile, newCa.caCertPem);
    expect((await listener.restartTransport()).trustGeneration).toBe(2);
    expect(bindingPeerOf(prior)).toBeUndefined();
    const expired = await send(oldClient);
    expect(bindingPeerOf(expired)).toBeUndefined();
    expect(admission(expired)).toEqual({
      ok: false,
      code: "forwarded_evidence_unverified",
    });
    const current = await send(newClient);
    expect(bindingPeerOf(current)?.leafThumbprintSha256()).toBe(
      newClient.thumbHex,
    );
    expect(admission(current)?.ok).toBe(true);
    expect(admission(await send())).toEqual({
      ok: false,
      code: "peer_not_bound",
    });
  });

  it("retains TLS protocol and session restrictions after a credential-only reload", async () => {
    const { pki, server } = fixture();
    const client = pki.issueClient("client");
    const { listener } = rotation({ pki, server, policy: "mtls_required" });
    try {
      const { port } = await listener.start();
      expect(await listener.restartTransport()).toEqual({
        credentialGeneration: 2,
        trustGeneration: 1,
      });
      expect(await acceptsTls12(port, pki.caCertPem, client)).toBe(false);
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
    }
  });
});
