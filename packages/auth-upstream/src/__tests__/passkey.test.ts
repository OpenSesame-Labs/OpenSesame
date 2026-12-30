import { describe, expect, it } from "vitest";
import type { PasskeyAssertion, PasskeyVerifyFn } from "../passkey.js";
import { createPasskeySeam } from "../passkey.js";

const assertion: PasskeyAssertion = {
  credentialId: "cred1",
  clientDataJSON: new Uint8Array([1]),
  authenticatorData: new Uint8Array([2]),
  signature: new Uint8Array([3]),
};

async function registered(
  principalId: string,
  counter: number,
  verifyAssertion?: PasskeyVerifyFn,
) {
  const seam = verifyAssertion
    ? createPasskeySeam({ verifyAssertion })
    : createPasskeySeam();
  await seam.register(principalId, {
    credentialId: assertion.credentialId,
    publicKey: new Uint8Array([9]),
    counter,
  });
  return seam;
}
const accepted = (principalId: string) => ({ ok: true, principalId });
const reporting =
  (newCounter: number): PasskeyVerifyFn =>
  async () => ({ ok: true, newCounter });

describe("passkey seam signature counter", () => {
  it.each([Number.NaN, Number.POSITIVE_INFINITY, -1, 1.5])(
    "refuses malformed counter %s",
    async (counter) => {
      const seam = await registered("prn_owner", 0, reporting(counter));
      expect(await seam.verify(assertion)).toEqual({ ok: false });
    },
  );
  it.each(["prn_owner", "prn_other"])(
    "refuses credential replacement by %s without changing the original",
    async (principalId) => {
      const seam = await registered(
        "prn_owner",
        4,
        async (_assertion, credential) => ({
          ok: credential.publicKey[0] === 9,
          newCounter: 5,
        }),
      );
      await expect(
        seam.register(principalId, {
          credentialId: "cred1",
          publicKey: new Uint8Array([8]),
          counter: 0,
        }),
      ).rejects.toThrow("Passkey credential already registered");
      await expect(seam.verify(assertion)).resolves.toEqual(
        accepted("prn_owner"),
      );
      await expect(seam.verify(assertion)).resolves.toEqual({ ok: false });
    },
  );

  it("persists an advancing counter across assertions", async () => {
    let counter = 5;
    const seam = await registered("prn_1", 4, async () => ({
      ok: true,
      newCounter: counter,
    }));

    await expect(seam.verify(assertion)).resolves.toEqual(accepted("prn_1"));
    // The same counter cannot be spent twice.
    await expect(seam.verify(assertion)).resolves.toEqual({ ok: false });

    counter = 6;
    await expect(seam.verify(assertion)).resolves.toEqual(accepted("prn_1"));
  });

  it("rejects a counter that regresses below the stored value", async () => {
    const seam = await registered("prn_2", 10, reporting(2));
    await expect(seam.verify(assertion)).resolves.toEqual({ ok: false });
  });

  it("spends an advancing counter only once across concurrent verifications", async () => {
    const seam = await registered("prn_owner", 4, reporting(5));
    const results = await Promise.all([
      seam.verify(assertion),
      seam.verify(assertion),
    ]);
    expect(results).toEqual([accepted("prn_owner"), { ok: false }]);
  });

  it("still accepts authenticators that do not implement a counter", async () => {
    const seam = await registered("prn_3", 0, reporting(0));
    await expect(seam.verify(assertion)).resolves.toEqual(accepted("prn_3"));
    await expect(seam.verify(assertion)).resolves.toEqual(accepted("prn_3"));
  });

  it("accepts a plain boolean verifier (dev/test injection)", async () => {
    const seam = await registered(
      "prn_4",
      0,
      async (a) => a.signature.byteLength > 0,
    );
    await expect(seam.verify(assertion)).resolves.toEqual(accepted("prn_4"));
  });

  it("lists and removes only the principal's own credentials", async () => {
    const seam = createPasskeySeam({ verifyAssertion: async () => true });
    const key = { publicKey: new Uint8Array([9]), counter: 0 };
    await seam.register("prn_a", { credentialId: "a1", ...key });
    await seam.register("prn_b", { credentialId: "b1", ...key });

    const own = await seam.list("prn_a");
    expect(own.map((c) => c.credentialId)).toEqual(["a1"]);
    expect(own[0]?.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    await expect(seam.remove("prn_a", "b1")).resolves.toBe(false);
    await expect(seam.remove("prn_a", "zz")).resolves.toBe(false);
    expect(await seam.list("prn_b")).toHaveLength(1);

    await expect(seam.remove("prn_a", "a1")).resolves.toBe(true);
    expect(await seam.list("prn_a")).toEqual([]);
    await expect(
      seam.verify({ ...assertion, credentialId: "a1" }),
    ).resolves.toEqual({ ok: false });
  });
});

describe("passkey seam without an injected verifier", () => {
  it("fails closed: verify throws instead of accepting anything", async () => {
    const seam = await registered("prn_1", 0);
    await expect(seam.verify(assertion)).rejects.toThrow(
      "Passkey verify not configured",
    );
  });

  it("returns ok:false for an unknown credential id", async () => {
    const seam = createPasskeySeam();
    await expect(seam.verify(assertion)).resolves.toEqual({ ok: false });
  });

  it.each([
    ["returns ok:false when the injected verifier rejects", false],
    [
      "treats a result object with ok:false as a rejection",
      { ok: false, newCounter: 99 },
    ],
  ] as const)("%s", async (_name, result) => {
    const seam = await registered("prn_1", 0, async () => result);
    await expect(seam.verify(assertion)).resolves.toEqual({ ok: false });
  });

  it("accepts a result object without a new counter (no clone signal)", async () => {
    const seam = await registered("prn_1", 7, async () => ({ ok: true }));
    await expect(seam.verify(assertion)).resolves.toEqual(accepted("prn_1"));
    // Counter is untouched, so a repeat assertion still verifies.
    await expect(seam.verify(assertion)).resolves.toEqual(accepted("prn_1"));
  });
});
