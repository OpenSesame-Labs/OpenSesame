import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { configureHost } from "../../host.js";
import { createTestHost } from "../../test-host.js";
import { fakeIndexedDb } from "../at-rest/fake-idb.test-support.js";
import { PeerApprovalQueue } from "../peer-trust/approval-queue.js";
import { ensurePeerArkSigningKey } from "../peer-trust/ark-key.js";
import {
  encodePeerTrustSignal,
  signedPeerTrustSignal,
} from "../peer-trust/signaling.js";
import { commitPeerTrustEnrollment } from "../peer-trust/store.js";
import { FakeBus, FakeNet } from "./live-fakes.js";
import { admitPeerTrustSignal } from "./peer-trust-admit.js";
import { classifyDuplicateName } from "./peer-trust-join.js";
import {
  createLivePeerJoinApproval,
  exportLivePeerTrustSignal,
  gateLivePeerTrustSignal,
} from "./peer-trust-peering.js";
import { endHosting, joinLive, leaveLive, startHosting } from "./session.js";
import type { LiveTransport } from "./transport.js";

const PROFILE: LiveTransport = {
  addresses: [],
  ice: [],
  relay: false,
  carriers: [],
};

async function peerRoom(admission: "open" | "invite", bus?: FakeBus) {
  const net = new FakeNet();
  const owner = await startHosting({
    title: "Peer trust",
    scope: { kind: "vault" },
    policy: "read",
    admission,
    minutes: 30,
    transport: net.transports(),
    routes: PROFILE,
    ...(bus && { carriers: bus.factory() }),
  });
  function join(
    name: string,
    peerTrustSignal: string,
    rememberedPeerFingerprint?: string,
  ) {
    return joinLive({
      link: owner.link,
      code: admission === "open" ? null : owner.code,
      name,
      note: "",
      transport: net.transports(),
      useRoutes: false,
      peerTrustSignal,
      ...(rememberedPeerFingerprint !== undefined && {
        rememberedPeerFingerprint,
      }),
    });
  }
  return { owner, join };
}

function peerLifecycle() {
  beforeEach(() => {
    const { factory } = fakeIndexedDb();
    configureHost(createTestHost({ indexedDB: factory }));
  });

  afterEach(() => {
    endHosting();
    leaveLive();
    configureHost(createTestHost());
  });
}

describe("peer trust gate", () => {
  peerLifecycle();

  it("refuses an empty signal instead of skipping the gate", async () => {
    const { join } = await peerRoom("open");
    await expect(join("Joiner", "   ")).rejects.toThrow(
      /peer_trust_refused:missing-signal/,
    );
    expect(await gateLivePeerTrustSignal("")).toMatchObject({
      ok: false,
      reason: "missing-signal",
    });
  });

  it("blocks a changed key", async () => {
    const exported = await exportLivePeerTrustSignal();
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    const remembered = `${"ab".repeat(32)}`;
    const gated = await gateLivePeerTrustSignal(exported.signal, remembered);
    expect(gated.ok).toBe(false);
    if (gated.ok) return;
    expect(gated.reason).toBe("changed-key");
    const { join } = await peerRoom("invite");
    await expect(join("Joiner", exported.signal, remembered)).rejects.toThrow(
      /peer_trust_refused:changed-key/,
    );
  });

  it("shows the same SAS on both sides and admits an open session at once", async () => {
    const exported = await exportLivePeerTrustSignal();
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    const { join, owner } = await peerRoom("open");
    const guest = await join("Ada", exported.signal);
    expect(guest.status.at).toBe("request");
    if (guest.status.at !== "request") return;
    const received = await owner.receive(guest.status.code);
    expect(received.kind).toBe("guest");
    const seated = owner.state.guests[0];
    expect(seated?.sas).toBe(guest.status.sas);
    expect(seated?.sas).toMatch(/^[0-9a-f]{4}(-[0-9a-f]{4}){3}$/);
    expect(seated?.reply).toBeTruthy();
    expect(owner.state.guests[0]?.state).toBe("replied");
  });

  it("flags a duplicate display name with the same key and warns on a clash", () => {
    const clash = classifyDuplicateName("Ada", "b".repeat(64), [
      { key: "seat-1", name: "Ada", fingerprint: "a".repeat(64) },
    ]);
    expect(clash.duplicate).toBe(false);
    expect(clash.clashKeys).toEqual(["seat-1"]);
    const same = classifyDuplicateName("Ada", "a".repeat(64), [
      { key: "seat-1", name: "Ada", fingerprint: "a".repeat(64) },
    ]);
    expect(same.duplicate).toBe(true);
  });

  it("refuses a second open seat with the same name and key", async () => {
    const exported = await exportLivePeerTrustSignal();
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    const { join, owner } = await peerRoom("invite");
    const first = await join("Ada", exported.signal);
    expect(first.status.at).toBe("request");
    if (first.status.at !== "request") return;
    await owner.receive(first.status.code);
    expect(owner.state.guests).toHaveLength(1);
    leaveLive();
    const second = await join("Ada", exported.signal);
    expect(second.status.at).toBe("request");
    if (second.status.at !== "request") return;
    const again = await owner.receive(second.status.code);
    expect(again.kind).toBe("duplicate");
    expect(owner.state.guests).toHaveLength(1);
  });
});

describe("queued peer approvals", () => {
  it("keeps concurrent requests and caps the ninth", () => {
    const queue = new PeerApprovalQueue(() => 1_000, "queue");
    for (let i = 0; i < 8; i += 1) {
      expect(queue.ensure(`peer-${i}`, "peer-join").status).toBe("pending");
    }
    expect(queue.ensure("peer-9", "peer-join").status).toBe("denied");
    expect(queue.listPending()).toHaveLength(8);
    const gate = createLivePeerJoinApproval();
    const first = gate.requestJoinApproval("one");
    gate.requestJoinApproval("two");
    expect(gate.queue.listPending()).toHaveLength(2);
    expect(gate.queue.approve(first.requestId ?? "", "one").status).toBe(
      "approved",
    );
    expect(gate.queue.listPending()).toHaveLength(1);
  });
});

async function enrolledSignal() {
  const committed = await commitPeerTrustEnrollment(undefined);
  expect(committed.ok).toBe(true);
  if (!committed.ok) throw new Error("Enrollment failed");
  const ark = await ensurePeerArkSigningKey();
  expect(ark).not.toBeNull();
  if (!ark) throw new Error("Missing signing key");
  const signal = await signedPeerTrustSignal(
    ark.privateKey,
    committed.envelope,
    "absent",
  );
  expect(signal).not.toBeNull();
  if (!signal) throw new Error("Missing signal");
  return {
    raw: encodePeerTrustSignal(signal),
    fingerprint: committed.record.spkiFingerprint,
  };
}

describe("admitPeerTrustSignal", () => {
  peerLifecycle();
  it("admits a valid signal and detects fingerprint change", async () => {
    const { raw, fingerprint } = await enrolledSignal();
    const first = await admitPeerTrustSignal(raw);
    expect(first.ok).toBe(true);
    const otherFp = `${fingerprint.slice(0, -1)}${fingerprint.endsWith("0") ? "1" : "0"}`;
    const changed = await admitPeerTrustSignal(raw, otherFp);
    expect(changed.ok).toBe(false);
    if (changed.ok) return;
    expect(changed.reason).toBe("changed-key");
  });
});

describe("live peer trust peering (PWA-only)", () => {
  peerLifecycle();

  it("exports a signal after enroll and admits it on the peer", async () => {
    const owner = await exportLivePeerTrustSignal();
    expect(owner.ok).toBe(true);
    if (!owner.ok) return;

    const { factory: joinerDb } = fakeIndexedDb();
    configureHost(createTestHost({ indexedDB: joinerDb }));
    await commitPeerTrustEnrollment(undefined);

    const admit = await gateLivePeerTrustSignal(owner.signal);
    expect(admit.ok).toBe(true);
    if (!admit.ok) return;
    expect(admit.spkiFingerprint).toBe(owner.spkiFingerprint);
    expect(admit.ownerDtls).toBe("absent");
  });

  it("refuses changed-key admit when a fingerprint is remembered", async () => {
    const owner = await exportLivePeerTrustSignal();
    expect(owner.ok).toBe(true);
    if (!owner.ok) return;

    const otherFp = `${"a".repeat(62)}bb`;
    const admit = await gateLivePeerTrustSignal(owner.signal, otherFp);
    expect(admit.ok).toBe(false);
    if (admit.ok) return;
    expect(admit.reason).toBe("changed-key");
  });

  it("refuses epoch downgrade when minimumEpoch is ahead of the signal", async () => {
    const { raw } = await enrolledSignal();
    const behind = await gateLivePeerTrustSignal(raw, undefined, 99);
    expect(behind.ok).toBe(false);
    if (behind.ok) return;
    expect(behind.reason).toBe("epoch-behind");
  });

  it("serialises concurrent peer join approvals without dropping one", () => {
    const gate = createLivePeerJoinApproval();
    const first = gate.requestJoinApproval("peer-a");
    const second = gate.requestJoinApproval("peer-b");
    expect(gate.queue.listPending()).toHaveLength(2);
    expect(gate.queue.approve(first.requestId ?? "", "peer-a").status).toBe(
      "approved",
    );
    expect(
      gate.queue.listPending().map((row) => row.terminalSessionId),
    ).toEqual(["peer-b"]);
    expect(gate.queue.approve(second.requestId ?? "", "peer-b").status).toBe(
      "approved",
    );
  });

  it("blocks software passkeys on high-risk peer verbs", () => {
    const gate = createLivePeerJoinApproval();
    expect(gate.passkeyAllowsVerb("software-passkey", "peer-reveal")).toBe(
      false,
    );
    expect(gate.passkeyAllowsVerb("passkey", "peer-reveal")).toBe(true);
    expect(gate.passkeyAllowsVerb("software-passkey", "peer-join")).toBe(true);
  });

  it("joinLive refuses an invalid peer trust signal before connecting", async () => {
    const { join } = await peerRoom("open", new FakeBus());
    await expect(join("Joiner", "not-a-valid-signal")).rejects.toThrow(
      /peer_trust_refused:invalid-signal/,
    );
  });

  it("joinLive admits a valid exported signal on the joiner", async () => {
    const ownerExport = await exportLivePeerTrustSignal();
    expect(ownerExport.ok).toBe(true);
    if (!ownerExport.ok) return;

    const { join } = await peerRoom("open", new FakeBus());
    const guest = await join("Joiner", ownerExport.signal);
    expect(guest).toBeTruthy();
    guest.leave();
  });
});
