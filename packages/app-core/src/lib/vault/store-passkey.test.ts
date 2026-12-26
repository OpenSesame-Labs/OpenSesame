import { type BoundaryValue, overlapCast } from "@opensesame/os-domain";
import {unlockVaultWithPasswordForTests, createVaultWithPasswordForTests} from "./password-unlock.test-support.js";
import { WrongPasswordError, randomBytes } from "@opensesame/vault-core";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { kvDelete, kvGet, kvSet } from "../kv.js";
import { clearNotices, listNotices } from "../notices.js";
import {
  BODY_PATH,
  HEADER_PATH,
  INDEX_PATH,
  MIGRATION_MARKER_PATH,
  PERSONAL_TOMB,
  tombFileKey,
  vfsFlush,
} from "../vfs.js";
import { ATTEMPTS_KEY, VaultStore } from "./store.js";
import type { PasskeyCeremony } from "./unlock-methods.js";
import { unlockMethodsSeams } from "./unlock-methods.js";
import {
  PASSWORD_SEAL_REFUSED_DETAIL,
  PASSWORD_SEAL_REFUSED_SUMMARY,
  PIN_SEAL_REFUSED_DETAIL,
  PIN_SEAL_REFUSED_SUMMARY,
  PasswordSealRefused,
  adoptSealedHeader,
  allowPasswordSealForTests,
  gateHeader,
  refusePasswordSealForTests,
  refusePasswordUnseal,
  runVaultOpen,
} from "./unlock-secret-guard.js";

const PASSWORD = "correct horse battery staple";

/** The personal tomb's vault files — where header/body live now (ADR 0063). */
const HEADER_KEY = tombFileKey(PERSONAL_TOMB, HEADER_PATH);
const BODY_KEY = tombFileKey(PERSONAL_TOMB, BODY_PATH);

/**
 * The WebAuthn ceremony needs a real authenticator; everything around it —
 * wrapping, unwrapping, header persistence — runs for real. These stand-ins
 * return the PRF output a platform authenticator would have produced.
 */
type CeremonyFixture = {
  prfOutput: ArrayBuffer | null;
  failCreate: BoundaryValue;
  failGet: BoundaryValue;
  noPrf: boolean;
};

const ceremony = vi.hoisted(
  (): CeremonyFixture => ({
    prfOutput: null,
    failCreate: null,
    failGet: null,
    noPrf: false,
  }),
);

const originalUnlockMethodsSeams = { ...unlockMethodsSeams };
Object.assign(unlockMethodsSeams, {
  createPasskeyUnlockCeremony: async (
    _rpId?: string,
    signal?: AbortSignal,
  ): Promise<PasskeyCeremony> => {
    if (signal?.aborted) {
      throw new DOMException("The operation was aborted.", "AbortError");
    }
    if (ceremony.failCreate) throw ceremony.failCreate;
    const prfOutput: ArrayBuffer = overlapCast(randomBytes(32).buffer);
    ceremony.prfOutput = prfOutput;
    return {
      credential: overlapCast({ rawId: randomBytes(16).buffer }),
      prfOutput,
      prfSalt: randomBytes(32),
      userId: randomBytes(16),
    };
  },
  getPasskeyUnlockCeremony: async (): Promise<ArrayBuffer> => {
    if (ceremony.failGet) throw ceremony.failGet;
    if (ceremony.noPrf || !ceremony.prfOutput) {
      throw new Error(
        "This authenticator did not return a WebAuthn PRF result for unlock.",
      );
    }
    return ceremony.prfOutput;
  },
});
afterAll(() => {
  Object.assign(unlockMethodsSeams, originalUnlockMethodsSeams);
});

beforeEach(async () => {
  await vfsFlush();
  kvDelete(ATTEMPTS_KEY);
  kvDelete(HEADER_KEY);
  kvDelete(BODY_KEY);
  kvDelete(tombFileKey(PERSONAL_TOMB, MIGRATION_MARKER_PATH));
  kvDelete(tombFileKey(PERSONAL_TOMB, INDEX_PATH));
  ceremony.prfOutput = null;
  ceremony.failCreate = null;
  ceremony.failGet = null;
  ceremony.noPrf = false;
});

describe("VaultStore passkey unlock", () => {
  it("seals a new vault with a passkey and no master password", async () => {
    const store = new VaultStore();
    await store.createWithPasskey();
    const header = store.getSnapshot().header;
    expect(header?.unlocks?.passkey).toBeDefined();
    expect(header?.wrap).toBeUndefined();
    expect(header?.kdf).toBeUndefined();
    expect(store.getSnapshot().status).toBe("unlocked");
    store.lock();

    const reopened = new VaultStore();
    await reopened.unlockWithPasskey();
    expect(reopened.getSnapshot().status).toBe("unlocked");
  });

  it("does not persist a vault if passkey creation fails", async () => {
    ceremony.failCreate = new Error("no authenticator");
    const store = new VaultStore();
    await expect(store.createWithPasskey()).rejects.toThrow(/no authenticator/);
    expect(store.getSnapshot().status).toBe("empty");
    expect(kvGet(HEADER_KEY)).toBeNull();
  });

  it("does not persist a vault if the first-run ceremony is aborted", async () => {
    const store = new VaultStore();
    const controller = new AbortController();
    controller.abort();
    const failure = await store
      .createWithPasskey(controller.signal)
      .catch((error: BoundaryValue) => error);
    expect(failure).toBeInstanceOf(DOMException);
    if (!(failure instanceof DOMException)) throw failure;
    expect(failure.name).toBe("AbortError");
    expect(store.getSnapshot().status).toBe("empty");
    expect(kvGet(HEADER_KEY)).toBeNull();
  });

  it("enrolls a passkey and unlocks with it after locking", async () => {
    const store = new VaultStore();
    await createVaultWithPasswordForTests(store, PASSWORD);
    await store.enrollPasskey();
    expect(store.getSnapshot().header?.unlocks?.passkey).toBeDefined();
    store.lock();

    const reopened = new VaultStore();
    await reopened.unlockWithPasskey();
    expect(reopened.getSnapshot().status).toBe("unlocked");
    expect(reopened.isUnlocked()).toBe(true);
  });

  it("removes an enrolled passkey and refuses it afterwards", async () => {
    const store = new VaultStore();
    await createVaultWithPasswordForTests(store, PASSWORD);
    await store.enrollPasskey();
    await store.removePasskey();
    expect(store.getSnapshot().header?.unlocks?.passkey).toBeUndefined();
    store.lock();

    const reopened = new VaultStore();
    await expect(reopened.unlockWithPasskey()).rejects.toThrow(
      /did not unlock/,
    );
  });

  it("keeps the last primary method when removing a passkey", async () => {
    const store = new VaultStore();
    await createVaultWithPasswordForTests(store, PASSWORD);
    await store.enrollPasskey();
    await store.removePassword();
    await expect(store.removePasskey()).rejects.toThrow(/at least one primary/);
  });

  it("surfaces a cancelled ceremony without counting a failed attempt", async () => {
    const store = new VaultStore();
    await createVaultWithPasswordForTests(store, PASSWORD);
    await store.enrollPasskey();
    store.lock();

    ceremony.failGet = new Error(
      "Passkey was cancelled or timed out. Try again, or use a PIN / password unlock instead.",
    );
    const reopened = new VaultStore();
    await expect(reopened.unlockWithPasskey()).rejects.toThrow(/cancelled/);
    // A cancelled ceremony is not a wrong credential.
    expect(reopened.getSnapshot().failedAttempts).toBe(0);
  });

  it("counts a passkey whose PRF does not unwrap the vault", async () => {
    const store = new VaultStore();
    await createVaultWithPasswordForTests(store, PASSWORD);
    await store.enrollPasskey();
    store.lock();

    // A different passkey: the ceremony succeeds but the wrap does not open.
    ceremony.prfOutput = overlapCast(randomBytes(32).buffer);
    const reopened = new VaultStore();
    await expect(reopened.unlockWithPasskey()).rejects.toBeInstanceOf(
      WrongPasswordError,
    );
    expect(reopened.getSnapshot().failedAttempts).toBe(1);
  });

  it("normalizes a non-Error ceremony failure", async () => {
    const store = new VaultStore();
    await createVaultWithPasswordForTests(store, PASSWORD);
    await store.enrollPasskey();
    store.lock();

    ceremony.failGet = overlapCast("string failure");
    const reopened = new VaultStore();
    await expect(reopened.unlockWithPasskey()).rejects.toThrow(
      /Passkey unlock failed/,
    );
  });

  it("rethrows a deliberate abort unwrapped and counts no failed attempt", async () => {
    const store = new VaultStore();
    await createVaultWithPasswordForTests(store, PASSWORD);
    await store.enrollPasskey();
    store.lock();

    ceremony.failGet = new DOMException(
      "The operation was aborted.",
      "AbortError",
    );
    const reopened = new VaultStore();
    const failure = await reopened
      .unlockWithPasskey(new AbortController().signal)
      .catch((error: BoundaryValue) => error);
    expect(failure).toBeInstanceOf(DOMException);
    if (!(failure instanceof DOMException)) throw failure;
    expect(failure.name).toBe("AbortError");
    // Switching methods mid-ceremony is not a wrong credential.
    expect(reopened.getSnapshot().failedAttempts).toBe(0);
  });
});

const passwordHeaderFixture = {
  v: 1 as const,
  createdAt: "2026-01-01T00:00:00.000Z",
  kdf: {
    alg: "PBKDF2-SHA256" as const,
    saltB64: "c2FsdA",
    iterations: 600_000,
  },
  wrap: { ivB64: "aXY", ctB64: "Y3Q" },
};

describe("password seal refusal", () => {
  beforeEach(() => {
    refusePasswordSealForTests();
    clearNotices();
    kvDelete(HEADER_KEY);
  });

  afterEach(() => {
    clearNotices();
    kvDelete(HEADER_KEY);
    refusePasswordSealForTests();
  });

  it("does not offer a PIN as the way to open a vault", () => {
    expect(PASSWORD_SEAL_REFUSED_DETAIL).toBe(
      "Open this vault with a passkey. A password saved on an item inside the vault is unchanged.",
    );
    expect(PASSWORD_SEAL_REFUSED_DETAIL).not.toMatch(/pin/i);
    const refused = new PasswordSealRefused("personal");
    expect(refused.message).toBe(PASSWORD_SEAL_REFUSED_SUMMARY);
    expect(refused.statusNotice().body).toBe(PASSWORD_SEAL_REFUSED_SUMMARY);
    expect(refused.statusNotice().body).not.toContain(
      PASSWORD_SEAL_REFUSED_DETAIL,
    );
    // The PIN refusal is its own clear error, not the password wording.
    const pinRefused = new PasswordSealRefused("personal", "pin");
    expect(pinRefused.kind).toBe("pin");
    expect(pinRefused.message).toBe(PIN_SEAL_REFUSED_SUMMARY);
    expect(pinRefused.summary).toBe(PIN_SEAL_REFUSED_SUMMARY);
    expect(pinRefused.detail).toBe(PIN_SEAL_REFUSED_DETAIL);
    expect(pinRefused.message).not.toBe(PASSWORD_SEAL_REFUSED_SUMMARY);
    expect(pinRefused.notice().payload.seal).toBe("passkey");
  });

  it("refuses a password-wrapped header and keeps every other record", () => {
    expect(() => gateHeader(passwordHeaderFixture, "personal")).toThrow(
      PasswordSealRefused,
    );
    expect(gateHeader(null)).toBeNull();
    const passkey = {
      v: 1 as const,
      createdAt: passwordHeaderFixture.createdAt,
      unlocks: { passkey: { credentialIdB64: "cred" } },
    };
    expect(gateHeader(passkey as unknown as typeof passwordHeaderFixture)).toBe(
      passkey,
    );
    allowPasswordSealForTests();
    expect(gateHeader(passwordHeaderFixture)).toBe(passwordHeaderFixture);
  });

  it("turns a password wrap into the summary notice and leaves the header", () => {
    kvSet(HEADER_KEY, JSON.stringify(passwordHeaderFixture));
    const store = new VaultStore();
    expect(store.getSnapshot().status).toBe("locked");
    const notice = listNotices().find(
      (item) => item.id === "vault:password-seal-refused",
    );
    expect(notice?.body).toBe(PASSWORD_SEAL_REFUSED_SUMMARY);
    expect(notice?.body).not.toMatch(/pin/i);
    expect(() =>
      runVaultOpen(() => {
        throw new PasswordSealRefused();
      }),
    ).not.toThrow();
    expect(() =>
      runVaultOpen(() => {
        throw new Error("disk failed");
      }),
    ).toThrow(/disk failed/);
    expect(adoptSealedHeader(passwordHeaderFixture, "personal")).toBe(
      passwordHeaderFixture,
    );
  });

  it("still opens a password vault when the test allowance is on", async () => {
    allowPasswordSealForTests();
    const store = new VaultStore();
    await createVaultWithPasswordForTests(store, PASSWORD);
    await store.enrollPasskey();
    store.lock();
    const reopened = new VaultStore();
    await unlockVaultWithPasswordForTests(reopened, PASSWORD);
    expect(reopened.getSnapshot().status).toBe("unlocked");
  });

  it("refuses product create, pin create, enroll, re-key, and password unlock", async () => {
    const store = new VaultStore();
    await expect(store.create(PASSWORD)).rejects.toBeInstanceOf(
      PasswordSealRefused,
    );
    await expect(store.createWithPin("24681357")).rejects.toBeInstanceOf(
      PasswordSealRefused,
    );
    await expect(store.createWithPin("24681357")).rejects.toMatchObject({
      kind: "pin",
      summary: PIN_SEAL_REFUSED_SUMMARY,
    });
    await expect(store.enrollPassword(PASSWORD)).rejects.toBeInstanceOf(
      PasswordSealRefused,
    );
    await expect(
      store.changeMasterPassword(PASSWORD, "fourteen ungulate carriage nail"),
    ).rejects.toBeInstanceOf(PasswordSealRefused);
    await expect(store.unlock(PASSWORD)).rejects.toBeInstanceOf(
      PasswordSealRefused,
    );
    expect(() => refusePasswordUnseal("personal")).toThrow(PasswordSealRefused);
  });
});
