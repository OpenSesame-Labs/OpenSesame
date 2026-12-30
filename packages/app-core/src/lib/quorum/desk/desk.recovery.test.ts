/**
 * A recovery from start to finish through the desk: five people, five devices,
 * five virtual security keys, and nothing between them but pasted packets.
 */
import { describe, expect, it } from "vitest";
import { PAYLOAD } from "../world.test-support.js";
import { Clock, armedCircle, device, who } from "./harness.test-support.js";
import {
  DeskError,
  approvalsPacket,
  approveRequest,
  custodyStatus,
  finishRecovery,
  ingest,
  listRecoveries,
  openRecovery,
  readRequest,
  recoveryStatus,
  releaseShare,
  startRecoveryFlow,
} from "./index.js";
import { progressToward } from "./recovery-progress.js";

const contacts = (have: number) =>
  ({ have, need: 2, unit: "contacts" }) as const;

describe("a recovery through the desk", () => {
  it("arms the circle only when every guardian's key has reopened their share", async () => {
    const armed = await armedCircle(new Clock());
    expect(await custodyStatus(armed.owner, armed.circleId)).toMatchObject({
      total: 3,
      armed: true,
    });
    expect(armed.dealt.bundleFile).not.toBeNull();
    expect(armed.dealt.welcomes).toHaveLength(3);
    // No packet the owner hands out holds a plaintext share.
    for (const welcome of armed.dealt.welcomes) {
      expect(welcome.packet).not.toMatch(/\s/);
    }
  });

  it("recovers what the circle protects, with two of three guardians and the delay", async () => {
    const { clock, armed, recipient, started } = await beginRecovery();
    const view = await readRequest(who(armed, "Ada"), started.request);
    expect(view.phase).toBe("approve");
    expect(view.summary).toContain("Release the recovery key");

    for (const name of ["Ada", "Cy"]) {
      const approval = await approveRequest(who(armed, name), started.request);
      const { outcomes } = await ingest(recipient, started.requestId, approval);
      expect(outcomes).toEqual([{ ok: true }]);
    }

    clock.at(24 * 3600 + 1);
    const approvals = await approvalsPacket(recipient, started.requestId);
    for (const name of ["Ada", "Cy"]) {
      const release = await releaseShare(who(armed, name), {
        request: started.request,
        approvals,
      });
      const { outcomes } = await ingest(recipient, started.requestId, release);
      expect(outcomes).toEqual([{ ok: true }]);
    }
    expect(await openRecovery(recipient, started.requestId)).toEqual(PAYLOAD);
    // Opening is not the end: the recovery and its key are still on the device.
    expect(await recipient.pending.list("recovery:")).toHaveLength(1);
    await finishRecovery(recipient, started.requestId);
    expect(await recipient.pending.list("recovery:")).toEqual([]);
  });

  it("keeps everything a recovery needs in the pending store, nothing in memory", async () => {
    const { recipient, started } = await ready(["Ben", "Cy"]);
    expect(await openRecovery(recipient, started.requestId)).toEqual(PAYLOAD);
  });

  async function beginRecovery() {
    const clock = new Clock();
    const armed = await armedCircle(clock);
    // The owner is gone. A new device raises the request.
    const recipient = device(clock);
    const started = await startRecoveryFlow(recipient, {
      bundleText: armed.dealt.bundleFile ?? "",
      recipientLabel: "New laptop",
    });
    return { clock, armed, recipient, started };
  }

  async function ready(guardians = ["Ada", "Cy"]) {
    const { clock, armed, recipient, started } = await beginRecovery();
    for (const name of guardians) {
      const approval = await approveRequest(who(armed, name), started.request);
      await ingest(recipient, started.requestId, approval);
    }
    clock.at(24 * 3600 + 1);
    const approvals = await approvalsPacket(recipient, started.requestId);
    for (const name of guardians) {
      const release = await releaseShare(who(armed, name), {
        request: started.request,
        approvals,
      });
      await ingest(recipient, started.requestId, release);
    }
    return { recipient, started };
  }

  it("opens without ending the recovery: the same document again, and the recovery is still listed", async () => {
    const { recipient, started } = await ready();
    expect(await openRecovery(recipient, started.requestId)).toEqual(PAYLOAD);
    expect(await openRecovery(recipient, started.requestId)).toEqual(PAYLOAD);
    const listed = await listRecoveries(recipient);
    expect(listed.map((view) => view.requestId)).toEqual([started.requestId]);
    expect(listed[0]?.status).toEqual({ state: "complete" });
    // What a reload would find: the same stores, read afresh.
    expect((await recoveryStatus(recipient, started.requestId)).status).toEqual(
      {
        state: "complete",
      },
    );
  });

  it("ends a recovery only when told its document is safe, and then refuses to open it", async () => {
    const { recipient, started } = await ready();
    await openRecovery(recipient, started.requestId);
    await finishRecovery(recipient, started.requestId);
    expect(await listRecoveries(recipient)).toEqual([]);
    await expect(
      openRecovery(recipient, started.requestId),
    ).rejects.toMatchObject({ code: "no_recovery" });
    await expect(
      openRecovery(recipient, started.requestId),
    ).rejects.toBeInstanceOf(DeskError);
    // Ending one that is already over is not a failure.
    await expect(
      finishRecovery(recipient, started.requestId),
    ).resolves.toBeUndefined();
  });

  it("says how far approvals and releases have got against what the rule asks for", async () => {
    const { armed, recipient, started } = await beginRecovery();
    const need = contacts(0);
    expect(started.progress).toEqual({ approvals: need, releases: need });
    const approval = await approveRequest(who(armed, "Ben"), started.request);
    const { view } = await ingest(recipient, started.requestId, approval);
    expect(view.progress.approvals).toEqual({ ...need, have: 1 });
    expect(view.progress.releases).toEqual(need);
  });
});

const group = (id: string, threshold: number, guardianIds: string[]) => ({
  id,
  threshold,
  guardianIds,
});

describe("how far a recovery has got against the rule", () => {
  const oneGroup = {
    groupThreshold: 1,
    groups: [group("all", 2, ["a", "b", "c"])],
  };

  it("counts contacts against the number the single group asks for", () => {
    expect(progressToward(oneGroup, [])).toEqual(contacts(0));
    expect(progressToward(oneGroup, ["b"])).toEqual(contacts(1));
  });

  it("never counts past what is asked for, and never counts a stranger", () => {
    expect(progressToward(oneGroup, ["a", "b", "c"]).have).toBe(2);
    expect(progressToward(oneGroup, ["zed"]).have).toBe(0);
    expect(progressToward(oneGroup, ["a", "a"]).have).toBe(1);
  });

  it("counts groups that have met their own threshold when there is more than one", () => {
    const twoLevel = {
      groupThreshold: 2,
      groups: [
        group("family", 2, ["a", "b", "c"]),
        group("friends", 1, ["d", "e"]),
        group("work", 2, ["f", "g"]),
      ],
    };
    // One member short of the family's threshold: no group yet.
    expect(progressToward(twoLevel, ["a", "f"])).toEqual({
      have: 0,
      need: 2,
      unit: "groups",
    });
    // Friends are met by one; the family is still short.
    expect(progressToward(twoLevel, ["a", "d"]).have).toBe(1);
    expect(progressToward(twoLevel, ["a", "b", "d"])).toEqual({
      have: 2,
      need: 2,
      unit: "groups",
    });
    expect(progressToward(twoLevel, ["a", "b", "d", "f", "g"]).have).toBe(2);
  });
});
