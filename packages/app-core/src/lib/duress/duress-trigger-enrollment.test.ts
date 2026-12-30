import { defined } from "@opensesame/contracts";
import { describe, expect, it } from "vitest";
import {
  createIndependentCompartmentKey,
  openPrfAndCode,
  openProfileSlot,
  sealPrfAndCode,
  sealProfileSlot,
} from "./crypto/slots.js";
import {
  createEmptyEnrollmentState,
  enrollTrigger,
  selectTrigger,
} from "./trigger/enrollment.js";

const binding = {
  vaultRef: "v1",
  deviceBindingRef: "d1",
  policyRevision: 1,
  keyEpoch: 1,
};
const decoy = (key: Uint8Array) =>
  ({
    compartmentKey: key,
    actionCapability: null,
    presentation: "decoy",
  }) as const;

describe("trigger enrollment", () => {
  it("selects exactly one profile and preserves leading zeros", async () => {
    let state = createEmptyEnrollmentState(binding);
    state = { ...state, ownerConsent: true, rehearsalPassed: true };
    const key = createIndependentCompartmentKey();
    state = await enrollTrigger({
      state,
      code: "01234567",
      profileId: "decoy",
      triggerKind: "application_code",
      plaintext: decoy(key),
    });
    const miss = await selectTrigger("1234567", state);
    expect(miss.status).toBe("none");
    const hit = await selectTrigger("01234567", state);
    expect(hit.status).toBe("matched");
    if (hit.status === "matched") expect(hit.profileId).toBe("decoy");
  });
});

describe("duress slots + prf-and-code", () => {
  it("round-trips code slot and requires both PRF and code (AT-020..022)", async () => {
    const key = createIndependentCompartmentKey();
    const slot = await sealProfileSlot({
      code: "12345678",
      slotId: "s1",
      profileId: "p1",
      ...binding,
      plaintext: decoy(key),
    });
    const opened = await openProfileSlot("12345678", slot, binding);
    expect(opened?.presentation).toBe("decoy");

    const prf = crypto.getRandomValues(new Uint8Array(32));
    const env = await sealPrfAndCode({
      prfOutput: prf,
      code: "87654321",
      compartmentKey: key,
      profileId: "p1",
      vaultRef: "v1",
      policyRevision: 1,
      keyEpoch: 1,
    });
    expect(
      await openPrfAndCode({ prfOutput: prf, code: null, envelope: env }),
    ).toBeNull();
    expect(
      await openPrfAndCode({
        prfOutput: null,
        code: "87654321",
        envelope: env,
      }),
    ).toBeNull();
    const both = await openPrfAndCode({
      prfOutput: prf,
      code: "87654321",
      envelope: env,
    });
    expect(both).not.toBeNull();
    expect([...defined(both, "both")]).toEqual([...key]);
  });
});
