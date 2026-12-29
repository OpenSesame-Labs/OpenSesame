/** @vitest-environment jsdom */
import { overlapCast } from "@opensesame/os-domain";
import {
  generatePaymentApprovalKeyPair,
  signPaymentApprovalDigest,
} from "@opensesame/wallet-consent";
import {
  redactWalletExport,
  walletExportLeaksCanary,
} from "@opensesame/wallet-consent/redact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryStorage } from "../test-host.js";
import {
  buildLocalPaymentApprovalDigest,
  enrollPaymentApprovalKey,
  localPaymentApprovalIntent,
  resetPaymentApprovalKeys,
} from "./spending-consent.js";
import {
  clearSpendingLedgerStorage,
  getSpendingLedger,
  resetSpendingLedgerCache,
} from "./spending-ledger.js";
import {
  executeApprovedWalletPayment,
  issuePreparedSpend,
  proposeWalletPayment,
  requestWalletLeaseStop,
  resetWalletAgentBroker,
  walletPaymentStatus,
} from "./wallet-agent-broker.js";

const caller = { principalRef: "principal-owner" };
const OWNER_KEYS = generatePaymentApprovalKeyPair();

async function approvedIssue(
  proposalId: string,
  amount: string,
  keys = OWNER_KEYS,
) {
  const intent = localPaymentApprovalIntent({
    amount,
    recipient: "0xabc",
    allocationRef: "child-a",
  });
  const digest = await buildLocalPaymentApprovalDigest(intent);
  return issuePreparedSpend({
    proposalId,
    intent,
    proof: {
      boundDigest: digest,
      verifiedBytes: signPaymentApprovalDigest(digest, keys.privateKeyPkcs8),
      publicKeySpki: keys.publicKeySpki,
    },
  });
}

describe("wallet-agent-broker", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", memoryStorage());
    clearSpendingLedgerStorage();
    resetSpendingLedgerCache();
    resetWalletAgentBroker();
    resetPaymentApprovalKeys();
    enrollPaymentApprovalKey(OWNER_KEYS.publicKeySpki);
    getSpendingLedger().transact((tx) => {
      tx.openNode({
        nodeId: "household",
        ceiling: 1000n,
        strategy: "shared_counter",
      });
      tx.openNode({
        nodeId: "child-a",
        parentId: "household",
        ceiling: 0n,
        strategy: "shared_counter",
      });
    });
  });

  afterEach(() => {
    resetWalletAgentBroker();
    clearSpendingLedgerStorage();
    resetSpendingLedgerCache();
  });

  it("ignores payload identity claims that do not match the caller", () => {
    const result = proposeWalletPayment({
      caller,
      nodeId: "child-a",
      amount: "10",
      destination: "0xabc",
      claimedPrincipalRef: "forged-principal",
    });
    expect(result).toEqual({ ok: false, code: "CALLER_NOT_AUTHORIZED" });
  });

  it("refuses an approval self-signed with a key the owner never enrolled", async () => {
    const proposed = proposeWalletPayment({
      caller,
      nodeId: "child-a",
      amount: "10",
      destination: "0xabc",
    });
    if (!proposed.ok) throw new Error("expected proposal");
    const selfSigned = await approvedIssue(
      proposed.proposal.proposalId,
      "10",
      generatePaymentApprovalKeyPair(),
    );
    expect(selfSigned).toEqual({ ok: false, code: "key_not_enrolled" });
    // The refusal does not burn the proposal for the owner's real approval.
    const owner = await approvedIssue(proposed.proposal.proposalId, "10");
    expect(owner.ok).toBe(true);
  });

  it("refuses caller-constructed prepared refs", () => {
    const result = executeApprovedWalletPayment({
      caller,
      preparedRef: "prepared:forged",
      singleUseToken: "tok-forged",
    });
    expect(result).toEqual({ ok: false, code: "PREPARED_REF_INVALID" });
  });

  it("proposes then executes only an internally issued ref", async () => {
    const proposed = proposeWalletPayment({
      caller,
      nodeId: "child-a",
      amount: "10",
      destination: "0xabc",
    });
    expect(proposed.ok).toBe(true);
    if (!proposed.ok) return;
    expect(proposed.proposal.settles).toBe(false);
    const issued = await approvedIssue(proposed.proposal.proposalId, "10");
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;
    const executed = executeApprovedWalletPayment({
      caller,
      preparedRef: issued.prepared.ref,
      singleUseToken: issued.prepared.singleUseToken,
    });
    expect(executed).toMatchObject({ ok: true, state: "reserved" });
    const replay = executeApprovedWalletPayment({
      caller,
      preparedRef: issued.prepared.ref,
      singleUseToken: issued.prepared.singleUseToken,
    });
    expect(replay).toEqual({ ok: false, code: "PREPARED_REF_INVALID" });
  });

  it("refuses a second issue of the same proposal (WAL-D03)", async () => {
    const proposed = proposeWalletPayment({
      caller,
      nodeId: "child-a",
      amount: "10",
      destination: "0xabc",
    });
    expect(proposed.ok).toBe(true);
    if (!proposed.ok) return;
    const first = await approvedIssue(proposed.proposal.proposalId, "10");
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const availableBefore =
      getSpendingLedger().project("household")?.locallyAvailable;
    const second = await approvedIssue(proposed.proposal.proposalId, "10");
    expect(second).toEqual({ ok: false, code: "PROPOSAL_ALREADY_ISSUED" });
    const execFirst = executeApprovedWalletPayment({
      caller,
      preparedRef: first.prepared.ref,
      singleUseToken: first.prepared.singleUseToken,
    });
    expect(execFirst).toMatchObject({ ok: true, state: "reserved" });
    expect(getSpendingLedger().project("household")?.locallyAvailable).toBe(
      (availableBefore ?? 0n) - 10n,
    );
  });

  it("refuses issue without a digest-bound proof", async () => {
    const proposed = proposeWalletPayment({
      caller,
      nodeId: "child-a",
      amount: "10",
      destination: "0xabc",
    });
    expect(proposed.ok).toBe(true);
    if (!proposed.ok) return;
    const intent = localPaymentApprovalIntent({
      amount: "10",
      recipient: "0xabc",
      allocationRef: "child-a",
    });
    const digest = await buildLocalPaymentApprovalDigest(intent);
    const unsigned = await issuePreparedSpend({
      proposalId: proposed.proposal.proposalId,
      intent,
      proof: { boundDigest: digest, mechanism: "webauthn" },
    });
    expect(unsigned).toEqual({ ok: false, code: "unverified_assurance" });
  });

  it("refuses charging fees from the transfer allocation (WAL-E26)", async () => {
    const proposed = proposeWalletPayment({
      caller,
      nodeId: "child-a",
      amount: "10",
      destination: "0xabc",
    });
    expect(proposed.ok).toBe(true);
    if (!proposed.ok) return;
    const issued = await approvedIssue(proposed.proposal.proposalId, "10");
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;
    const before = getSpendingLedger().project("household")?.locallyAvailable;
    const refused = executeApprovedWalletPayment({
      caller,
      preparedRef: issued.prepared.ref,
      singleUseToken: issued.prepared.singleUseToken,
      feeAmount: "2",
      chargeFeeFromTransferBudget: true,
    });
    expect(refused).toEqual({ ok: false, code: "FEE_FROM_TRANSFER_REFUSED" });
    expect(getSpendingLedger().project("household")?.locallyAvailable).toBe(
      before,
    );
  });

  it("refuses execute when the service worker updates mid-payment (WAL-B09)", async () => {
    const proposed = proposeWalletPayment({
      caller,
      nodeId: "child-a",
      amount: "10",
      destination: "0xabc",
    });
    expect(proposed.ok).toBe(true);
    if (!proposed.ok) return;
    const issued = await approvedIssue(proposed.proposal.proposalId, "10");
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;
    const refused = executeApprovedWalletPayment({
      caller,
      preparedRef: issued.prepared.ref,
      singleUseToken: issued.prepared.singleUseToken,
      workerState: "activating",
    });
    expect(refused).toEqual({
      ok: false,
      code: "SERVICE_WORKER_UPDATE_REQUIRES_REAUTHORIZATION",
    });
  });

  it("redacts a secret canary from payment status exports (WAL-B17)", () => {
    const canary = "CANARY_wallet_status_export_secret";
    const exported = redactWalletExport(
      overlapCast({
        ...walletPaymentStatus(),
        secret: canary,
      }),
    );
    expect(walletExportLeaksCanary(exported, [canary])).toBe(false);
    expect(exported).not.toContain(canary);
  });

  it("does not expose secret/PAN/sign tools via stop", () => {
    expect(requestWalletLeaseStop({ leaseId: "missing" })).toEqual({
      ok: false,
      code: "LEASE_MISSING",
    });
  });
});
