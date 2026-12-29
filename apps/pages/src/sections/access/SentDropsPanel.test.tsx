/** @vitest-environment jsdom */
import { configureHost } from "@opensesame/app-core/host.js";
import { activitySeams } from "@opensesame/app-core/lib/activity-log.js";
import type { CompositionSnapshot } from "@opensesame/app-core/lib/capabilities/store-types.js";
import { capabilityPorts } from "@opensesame/app-core/lib/configuration/capabilities-ports.js";
import {
  double,
  installDoublePorts,
} from "@opensesame/app-core/lib/configuration/doubles/test-support.js";
import { clearNotices, listNotices } from "@opensesame/app-core/lib/notices.js";
import {
  flushSharingReceipts,
  noteDropRefused,
  resetSharingReceiptsForTest,
} from "@opensesame/app-core/lib/sharing-receipts.js";
import { sealDrop } from "@opensesame/app-core/lib/vault/drop.js";
import {
  createLocalDropClaim,
  localDropClaimSeams,
  resetLocalDropClaimsForTests,
} from "@opensesame/app-core/lib/vault/local-drop-claims.js";
import {
  listOutboundDrops,
  recordOutboundDrop,
  resetOutboundDropsForTests,
  seedOutboundDropForTests,
} from "@opensesame/app-core/lib/vault/outbound-drops.js";
import { unlockTomb } from "@opensesame/app-core/lib/vfs.js";
import { createTestHost } from "@opensesame/app-core/test-host.js";
import { mintVaultKey } from "@opensesame/vault-core";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useOnlineSeams } from "../../lib/use-online.js";
import { vaultHooksSeams } from "../../lib/vault/hooks.js";
import { AccessSection } from "../AccessSection.js";
import { SentDropsPanel } from "./SentDropsPanel.js";
import { renderAccess } from "./workspace-test-support.js";

const route = "/access?view=sessions#sent-drops";
const panel = () => renderAccess(<SentDropsPanel />, route);
const button = (name: string) => screen.findByRole("button", { name });
const confirm = async () => userEvent.click(await button("Confirm"));
const pending = () => expect(listOutboundDrops(tomb)[0]?.state).toBe("pending");

installDoublePorts();

function snapshotWithDrops(): CompositionSnapshot {
  const base = double.getSnapshot();
  if (base.plan === null) throw new Error("the double resolves a plan");
  const approved = [...base.plan.approvedCapabilities];
  if (!approved.includes("sharing.drops")) approved.push("sharing.drops");
  const capabilities = { ...base.plan.capabilities };
  const prior = capabilities["sharing.drops"];
  if (prior) {
    capabilities["sharing.drops"] = { ...prior, approved: true };
  }
  return {
    ...base,
    plan: {
      ...base.plan,
      approvedCapabilities: approved,
      capabilities,
    },
  };
}

// A new tomb each test: re-unlocking one name seals over the last key,
// and the next read fails the authentication tag.
let tomb = "";
let claimId = "";

beforeEach(async () => {
  tomb = `tomb.sent-panel.${crypto.randomUUID()}`;
  configureHost(createTestHost());
  const dropsSnapshot = snapshotWithDrops();
  resetLocalDropClaimsForTests();
  resetOutboundDropsForTests();
  vi.spyOn(localDropClaimSeams, "claimBase").mockReturnValue(
    "http://localhost:5180/OpenSesame",
  );
  unlockTomb(tomb, (await mintVaultKey()).vaultKey);
  vi.spyOn(activitySeams, "activeTomb").mockReturnValue(tomb);
  const realUseVault = vaultHooksSeams.useVault;
  vi.spyOn(vaultHooksSeams, "useVault").mockImplementation(() => ({
    ...realUseVault(),
    tomb,
  }));
  Object.assign(capabilityPorts, {
    compositionStore: {
      ...double,
      getSnapshot: () => dropsSnapshot,
    },
  });
  const { manifest } = await sealDrop({
    kind: "text",
    name: "API token",
    text: "secret",
  });
  const session = await createLocalDropClaim(manifest, 600_000);
  claimId = session.claimId;
  recordOutboundDrop({
    claimId: session.claimId,
    bearerToken: session.bearerToken,
    name: "API token",
    expiresAt: session.expiresAt,
    sourceItemId: "item_1",
    tomb,
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetSharingReceiptsForTest();
  resetLocalDropClaimsForTests();
  resetOutboundDropsForTests();
  clearNotices();
});

describe("AccessSection sent drops", () => {
  it("opens the Sent panel from sessions#sent-drops", async () => {
    vi.spyOn(useOnlineSeams, "useOnline").mockReturnValue(true);
    renderAccess(<AccessSection />, route);
    expect(await screen.findByRole("heading", { name: "Sent" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Revoke" })).toBeTruthy();
  });
});

describe("SentDropsPanel revoke", () => {
  async function arm() {
    panel();
    const key = await button("Revoke");
    await userEvent.click(key);
    expect(key.className).toContain("is-armed");
    return key;
  }

  it("arms revoke on first press and revokes on the second", async () => {
    await arm();
    pending();
    await confirm();
    await waitFor(() =>
      expect(listOutboundDrops(tomb)[0]?.state).toBe("revoked"),
    );
  });

  it("disarms revoke on blur", async () => {
    const key = await arm();
    fireEvent.blur(key);
    await waitFor(() => expect(key.className).not.toContain("is-armed"));
  });

  it("disarms revoke after four seconds like grant revoke", async () => {
    panel();
    const key = await button("Revoke");
    vi.useFakeTimers();
    fireEvent.click(key);
    act(() => {
      vi.advanceTimersByTime(3999);
    });
    expect(key.className).toContain("is-armed");
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(key.className).not.toContain("is-armed");
    pending();
    expect(claimId).toBeTruthy();
  });

  it("shows one refused line whose wrong-code count rises", async () => {
    resetSharingReceiptsForTest();
    noteDropRefused(claimId, 1);
    noteDropRefused(claimId, 2);
    await flushSharingReceipts();
    panel();
    expect(await screen.findByText("Refused · 2 wrong codes")).toBeTruthy();
    expect(screen.getAllByText("Refused · 2 wrong codes")).toHaveLength(1);
  });

  it("keeps a nonlocal send pending and reports unavailable revocation", async () => {
    resetOutboundDropsForTests();
    recordOutboundDrop({
      claimId: "hosted-claim",
      bearerToken: "osc_clm_hosted-claim.secret",
      name: "Hosted fixture",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      tomb,
    });
    panel();
    await userEvent.click(await button("Revoke"));
    await confirm();
    await waitFor(() =>
      expect(listNotices()).toContainEqual(
        expect.objectContaining({ body: "Revoke unavailable." }),
      ),
    );
    pending();
    expect(screen.queryByRole("img", { name: "Revoked" })).toBeNull();
  });

  it("does not repeat an old revoked claim for a portable copy or offer revocation", async () => {
    resetOutboundDropsForTests();
    seedOutboundDropForTests({
      claimId: "portable-old",
      bearerToken: `osc_pdrop_${"A".repeat(22)}.${"B".repeat(43)}`,
      name: "Old portable copy",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      createdAt: new Date().toISOString(),
      state: "revoked",
      vaultItemId: null,
      sourceItemId: null,
      tomb,
    });
    panel();
    expect(
      await screen.findByRole("img", { name: "Copy shared" }),
    ).toBeTruthy();
    // The disclosure is a fact on the row, not a caption under it.
    expect(
      screen.getByText("Reopens after expiry · cannot be revoked"),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Revoke" })).toBeNull();
    expect(screen.queryByRole("img", { name: "Revoked" })).toBeNull();
  });
});
