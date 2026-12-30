import type { RootProtectionManifest } from "@opensesame/vault-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeAwsKmsConfig } from "../../aws-kms-config.js";
import { kvGet } from "../../kv.js";
import { PERSONAL_TOMB } from "../../vfs.js";
import { VaultStore } from "../store.js";
import { awsKmsConnection } from "./cloud-connection.js";
import { provenExternalRecord } from "./enroll-external.js";
import { ProtectionError } from "./errors.js";
import {
  GCP_KEY,
  HEADER_KEY,
  KEY_ARN,
  OTHER_ARN,
  aws,
  awsFake,
  clearVaultSurface,
  gcpFake,
  openStore,
  reopen,
} from "./protector-enrollment.test-support.js";
import { protectorCanBeTested } from "./protector-proof.js";

const stores: VaultStore[] = [];
async function openTrackedStore() {
  const store = await openStore();
  stores.push(store);
  return store;
}
function googleKey(connectionConfigVersion: string, onEncrypt?: () => void) {
  return {
    kind: "gcp-kms" as const,
    transport: gcpFake(onEncrypt),
    keyName: GCP_KEY,
    connectionId: "gcp-kms",
    connectionConfigVersion,
  };
}
describe("enrolling a cloud KMS key", () => {
  beforeEach(clearVaultSurface);
  afterEach(() => {
    for (const store of stores.splice(0)) store.lock();
  });

  it("wraps only a 32-byte secret, proves the round trip, and re-proves next session", async () => {
    const store = await openTrackedStore();
    const transport = awsFake(KEY_ARN);
    const candidate = await store.protection.enrollExternal(aws(transport));
    expect(candidate.record.kind).toBe("aws-kms");
    expect(candidate.record.proofStatus).toBe("verified");
    expect(candidate.record.lastEvidence?.kind).toBe("cloud-live");
    await store.protection.commitEnrollment(candidate.operationId);

    const again = await reopen(store);
    stores.push(again);
    const id = candidate.record.protectorId;
    const proved = await again.protection.testProtector(id, {
      aws: aws(transport),
    });
    expect(proved.proofStatus).toBe("verified");

    await expect(
      again.protection.testProtector(id, {
        aws: aws(awsFake(OTHER_ARN), OTHER_ARN),
      }),
    ).rejects.toMatchObject({ code: "context_mismatch" });
    await expect(
      again.protection.testProtector(id, {
        aws: aws(awsFake(KEY_ARN, { deny: true })),
      }),
    ).rejects.toMatchObject({ code: "provider_denied" });
    await expect(again.protection.testProtector(id, {})).rejects.toMatchObject({
      code: "unavailable",
    });
  });

  it("never lets the credential reach the header", async () => {
    const store = await openTrackedStore();
    await writeAwsKmsConfig(PERSONAL_TOMB, {
      keyArn: KEY_ARN,
      accessKeyId: "AKIATESTACCESSKEY1",
      secretAccessKey: "sk-live-canary-secret",
    });
    const seen: string[] = [];
    const connection = await awsKmsConnection(PERSONAL_TOMB, async (url) => {
      seen.push(String(url));
      return new Response("{}", { status: 400 });
    });
    expect(connection.keyArn).toBe(KEY_ARN);
    expect(connection.connectionConfigVersion).toBe("1");
    await expect(
      store.protection.enrollExternal({ kind: "aws-kms", ...connection }),
    ).rejects.toMatchObject({ code: "provider_denied" });
    expect(seen).toEqual(["https://kms.us-west-2.amazonaws.com/"]);
    expect(kvGet(HEADER_KEY) ?? "").not.toContain("sk-live-canary-secret");
    expect(
      store.protection.listProtectors().some((r) => r.kind === "aws-kms"),
    ).toBe(false);
  });

  it("asks for the saved connection first when none is sealed", async () => {
    await openTrackedStore();
    await expect(awsKmsConnection(PERSONAL_TOMB)).rejects.toMatchObject({
      code: "unavailable",
    });
  });

  it("enrolls Google Cloud KMS the same way and refuses a repeat", async () => {
    const store = await openTrackedStore();
    const gcp = googleKey("3");
    const candidate = await store.protection.enrollExternal(gcp);
    expect(candidate.record.kind).toBe("gcp-kms");
    expect(candidate.record.proofStatus).toBe("verified");
    await store.protection.commitEnrollment(candidate.operationId);
    const proved = await store.protection.testProtector(
      candidate.record.protectorId,
      { gcp },
    );
    expect(proved.kind === "gcp-kms" && proved.connectionConfigVersion).toBe(
      "3",
    );
    // Keep another session on the same vault open during the repeat attempt.
    const peer = new VaultStore();
    stores.push(peer);
    await peer.unlockWithPasskey();
    await expect(store.protection.enrollExternal(gcp)).rejects.toMatchObject({
      code: "duplicate_protector_id",
    });
  });

  it("drops an enrollment whose vault locked while the provider was answering", async () => {
    const store = await openTrackedStore();
    let cancel: () => void = () => undefined;
    const gcp = googleKey("1", () => cancel());
    cancel = () => store.protection.cancelPendingOps();
    await expect(store.protection.enrollExternal(gcp)).rejects.toBeInstanceOf(
      ProtectionError,
    );
    expect(
      store.protection.listProtectors().some((r) => r.kind === "gcp-kms"),
    ).toBe(false);
  });
});

describe("what Test is offered for", () => {
  it("names the kinds whose capsule a browser can open", () => {
    for (const kind of [
      "recovery-key",
      "age-recipient",
      "age-webauthn",
      "aws-kms",
      "gcp-kms",
    ] as const) {
      expect(protectorCanBeTested(kind)).toBe(true);
    }
    for (const kind of [
      "password",
      "pin",
      "webauthn-prf",
      "yubikey-piv-age",
      "azure-key-vault-keys",
      "device-local",
    ] as const) {
      expect(protectorCanBeTested(kind)).toBe(false);
    }
  });
});

const cancellationManifest: RootProtectionManifest = {
  schemaVersion: 1,
  vaultId: "vault-cancellation",
  rootKeyId: "root-cancellation",
  rootEpoch: 1,
  revision: 1,
  purpose: "human-vault-root",
  records: [],
};

function provider(kind: "aws-kms" | "gcp-kms") {
  if (kind === "aws-kms") {
    const transport = awsFake(KEY_ARN);
    return {
      enrollment: aws(transport),
      encrypt: vi.spyOn(transport, "encrypt"),
      decrypt: vi.spyOn(transport, "decrypt"),
    };
  }
  const enrollment = googleKey("1");
  const { transport } = enrollment;
  return {
    enrollment,
    encrypt: vi.spyOn(transport, "encrypt"),
    decrypt: vi.spyOn(transport, "decrypt"),
  };
}

describe("loading a selected cloud protector", () => {
  for (const kind of ["aws-kms", "gcp-kms"] as const) {
    it(`cancels ${kind} before its newly loaded provider receives key material`, async () => {
      const controller = new AbortController();
      const { enrollment, encrypt, decrypt } = provider(kind);
      const pending = provenExternalRecord({
        enrollment,
        base: cancellationManifest,
        rootKey: crypto.getRandomValues(new Uint8Array(32)),
        operationId: "canceled-cloud-enrollment",
        sessionGeneration: 1,
        signal: controller.signal,
        context: (protectorId) => ({
          vaultId: cancellationManifest.vaultId,
          rootKeyId: cancellationManifest.rootKeyId,
          rootEpoch: cancellationManifest.rootEpoch,
          purpose: cancellationManifest.purpose,
          protectorId,
        }),
      });
      controller.abort();
      await expect(pending).rejects.toMatchObject({ code: "canceled" });
      expect(encrypt).not.toHaveBeenCalled();
      expect(decrypt).not.toHaveBeenCalled();
      expect(cancellationManifest.records).toEqual([]);
    });
  }
});
