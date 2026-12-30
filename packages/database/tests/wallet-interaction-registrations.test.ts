import { randomBytes } from "node:crypto";
import type { Interaction } from "@opensesame/os-domain";
import { beforeEach, describe, expect, it } from "vitest";
import {
  ConflictError,
  type InteractionProofAttemptRepository,
  NotFoundError,
  type WalletRegistrationRepository,
} from "../src/index.js";
import {
  type Fixture,
  makeProofAttempt,
  makeRegistration,
  runWalletContract,
} from "./wallet-interaction-test-helpers.js";

function walletRegistrationContract(
  label: string,
  setup: () => Promise<Fixture>,
) {
  describe(`${label}.walletRegistrations`, () => {
    let repo: WalletRegistrationRepository;
    let approverId: string;

    beforeEach(async () => {
      const fx = await setup();
      repo = fx.repos.walletRegistrations;
      approverId = fx.approverId;
    });

    it("round-trips a registration", async () => {
      const reg = makeRegistration({
        approverPrincipalId: approverId,
        providerSubject: "wallet_subject",
        passReferenceDigest: Uint8Array.from(randomBytes(16)),
        expiresAt: new Date("2026-04-01T00:00:00.000Z"),
      });
      const written = await repo.register(reg);
      expect(written).toEqual(reg);
      const read = await repo.getById(reg.id);
      expect(read).toEqual(reg);
    });

    it("allows one active pass per provider per subject", async () => {
      const first = makeRegistration();
      await repo.register(first);
      const second = makeRegistration({
        subjectKind: first.subjectKind,
        subjectId: first.subjectId,
      });
      await expect(repo.register(second)).rejects.toBeInstanceOf(ConflictError);

      // Revoking the first frees the slot — a re-issue is legitimate.
      await repo.updateWithVersion(first.id, first.version, {
        status: "revoked",
        revokedAt: new Date(),
      });
      const reissued = await repo.register(second);
      expect(reissued.id).toBe(second.id);
    });

    it("allows one active registration per provider object", async () => {
      const first = makeRegistration();
      await repo.register(first);
      const clash = makeRegistration({
        providerObjectRef: first.providerObjectRef,
      });
      await expect(repo.register(clash)).rejects.toBeInstanceOf(ConflictError);
    });

    it("finds active registrations and lists an approver's", async () => {
      const reg = makeRegistration({ approverPrincipalId: approverId });
      await repo.register(reg);
      expect(
        (
          await repo.findActiveBySubject(
            reg.provider,
            reg.subjectKind,
            reg.subjectId,
          )
        )?.id,
      ).toBe(reg.id);
      expect(
        (await repo.findActiveByObjectRef(reg.provider, reg.providerObjectRef))
          ?.id,
      ).toBe(reg.id);
      const listed = await repo.listForApprover(approverId);
      expect(listed.map((r) => r.id)).toContain(reg.id);
    });

    it("moves through its lifecycle under optimistic concurrency", async () => {
      const reg = await repo.register(makeRegistration());
      const revoked = await repo.updateWithVersion(reg.id, reg.version, {
        status: "revoked",
        revokedAt: new Date("2026-03-04T06:00:00.000Z"),
      });
      expect(revoked.status).toBe("revoked");
      expect(revoked.version).toBe(reg.version + 1);
      // A stale version loses.
      await expect(
        repo.updateWithVersion(reg.id, reg.version, { status: "expired" }),
      ).rejects.toBeInstanceOf(ConflictError);
      await expect(
        repo.updateWithVersion("wreg_missing", 1, { status: "expired" }),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    it("sweeps active registrations past their expiry", async () => {
      const past = makeRegistration({
        expiresAt: new Date("2026-03-04T04:00:00.000Z"),
      });
      const future = makeRegistration({
        expiresAt: new Date("2099-01-01T00:00:00.000Z"),
      });
      await repo.register(past);
      await repo.register(future);
      const swept = await repo.expireDue(new Date("2026-03-04T05:00:00.000Z"));
      expect(swept).toBe(1);
      expect((await repo.getById(past.id))?.status).toBe("expired");
      expect((await repo.getById(future.id))?.status).toBe("active");
    });
  });
}

runWalletContract(walletRegistrationContract);

function proofAttemptContract(label: string, setup: () => Promise<Fixture>) {
  describe(`${label}.interactionProofAttempts`, () => {
    let repo: InteractionProofAttemptRepository;
    let interaction: Interaction;

    beforeEach(async () => {
      const fx = await setup();
      repo = fx.repos.interactionProofAttempts;
      interaction = await fx.newInteraction();
    });

    it("round-trips an attempt, digest bytes intact", async () => {
      const attempt = makeProofAttempt(interaction.id, {
        outcome: "accepted",
        assurance: "verified",
        credentialRef: "cred_abc",
      });
      const written = await repo.record(attempt);
      expect(written).toEqual(attempt);

      const read = await repo.getById(attempt.id);
      expect(read).toEqual(attempt);
      expect(read?.proofInputDigest).toEqual(attempt.proofInputDigest);
      expect(read?.createdAt).toBeInstanceOf(Date);
    });

    it("refuses the same proof input twice — the durable replay defence", async () => {
      const digest = Uint8Array.from(randomBytes(32));
      await repo.record(
        makeProofAttempt(interaction.id, { proofInputDigest: digest }),
      );
      await expect(
        repo.record(
          makeProofAttempt(interaction.id, { proofInputDigest: digest }),
        ),
      ).rejects.toBeInstanceOf(ConflictError);
    });

    it("finalizes exactly once — a second accepted proof collides", async () => {
      await repo.record(
        makeProofAttempt(interaction.id, { outcome: "accepted" }),
      );
      await expect(
        repo.record(makeProofAttempt(interaction.id, { outcome: "accepted" })),
      ).rejects.toBeInstanceOf(ConflictError);

      const accepted = await repo.getAcceptedForInteraction(interaction.id);
      expect(accepted?.outcome).toBe("accepted");
    });

    it("keeps a durable attempt budget across the count read", async () => {
      const base = new Date("2026-03-04T05:00:00.000Z");
      for (let i = 0; i < 3; i += 1) {
        await repo.record(
          makeProofAttempt(interaction.id, {
            createdAt: new Date(base.getTime() + i * 1000),
          }),
        );
      }
      // An old attempt outside the window must not count against the budget.
      await repo.record(
        makeProofAttempt(interaction.id, {
          createdAt: new Date(base.getTime() - 3_600_000),
        }),
      );
      const recent = await repo.countRecentForInteraction(interaction.id, base);
      expect(recent).toBe(3);
    });

    it("looks an attempt up by its proof input digest", async () => {
      const digest = Uint8Array.from(randomBytes(32));
      const attempt = await repo.record(
        makeProofAttempt(interaction.id, { proofInputDigest: digest }),
      );
      const found = await repo.findByProofInputDigest(digest);
      expect(found?.id).toBe(attempt.id);
      expect(
        await repo.findByProofInputDigest(Uint8Array.from(randomBytes(32))),
      ).toBeNull();
    });
  });
}

runWalletContract(proofAttemptContract);
