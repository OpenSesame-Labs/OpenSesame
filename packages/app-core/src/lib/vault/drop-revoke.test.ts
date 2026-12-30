import { type DropItem, createItem } from "@opensesame/vault-core";
import { afterEach, describe, expect, it } from "vitest";
import { sealDrop, sweepDrops } from "./drop.js";
import { revokeDropVaultItem } from "./drop-revoke.js";
import {
  createLocalDropClaim,
  localDropClaimSeams,
  pollLocalDropClaim,
  resetLocalDropClaimsForTests,
} from "./local-drop-claims.js";
import { resetOutboundDropsForTests } from "./outbound-drops.js";

const lifetimeMs = 600_000;

describe("revokeDropVaultItem", () => {
  const { claimBase } = localDropClaimSeams;
  function resetDrops() {
    localDropClaimSeams.claimBase = claimBase;
    resetLocalDropClaimsForTests();
    resetOutboundDropsForTests();
  }
  afterEach(resetDrops);
  it("revokes the local claim for a vault drop record", async () => {
    resetDrops();
    localDropClaimSeams.claimBase = () => "http://localhost:5180/OpenSesame";
    const { manifest } = await sealDrop({
      kind: "text",
      name: "Deploy",
      text: "tok",
    });
    const session = await createLocalDropClaim(manifest, lifetimeMs);
    const drop = {
      ...createItem("drop", "Deploy"),
      claimId: session.claimId,
      bearerToken: session.bearerToken,
      expiresAt: session.expiresAt,
      state: "pending" as const,
    };
    await revokeDropVaultItem(drop);
    await expect(
      pollLocalDropClaim(session.claimId, session.bearerToken),
    ).resolves.toBe("revoked");
  });
});

function consumed(): DropItem {
  return {
    ...createItem("drop", "Deploy token"),
    claimId: "clm_1",
    bearerToken: "osc_clm_clm_1.secret",
    expiresAt: new Date(Date.now() + lifetimeMs).toISOString(),
    state: "consumed",
  };
}

describe("sweepDrops under a signal", () => {
  it("stops between drops once its signal aborts", async () => {
    const first = consumed();
    const second = consumed();
    const stop = new AbortController();
    const purged: string[] = [];
    await sweepDrops(
      [first, second],
      async (id) => {
        purged.push(id);
        stop.abort();
        await Promise.resolve();
      },
      stop.signal,
    );
    expect(purged).toEqual([first.id]);
  });
});
