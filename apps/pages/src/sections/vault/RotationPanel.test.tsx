/** @vitest-environment jsdom */
import { planWith } from "@opensesame/app-core/lib/capabilities/__tests__/plan-with.js";
import { CAPABILITY_CATALOG } from "@opensesame/app-core/lib/capabilities/catalog.js";
import { capabilityPorts } from "@opensesame/app-core/lib/configuration/capabilities-ports.js";
import {
  double,
  installDoublePorts,
} from "@opensesame/app-core/lib/configuration/doubles/test-support.js";
import {
  connectRoadSeams,
  resetConnectRoadSeams,
} from "@opensesame/app-core/lib/connect-roads.js";
import {
  clearNotices,
  listNotices,
  setStatusNotice,
} from "@opensesame/app-core/lib/notices.js";
import {
  type PasswordResetVaultUiSeams,
  installPasswordResetVaultUi,
} from "@opensesame/app-core/lib/password-reset/vault-ui-seam.js";
import {
  clearRotationQueue,
  enqueueManualRotation,
  loadRotationEvents,
} from "@opensesame/app-core/lib/vault/rotation-queue.js";
import * as rotationRelay from "@opensesame/app-core/lib/vault/rotation-relay.js";
import { rotationSeams } from "@opensesame/app-core/lib/vault/rotation-relay.js";
import { type VaultItem, createItem } from "@opensesame/vault-core";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RotationPanel } from "./RotationPanel.js";
import { promptConfigurePasswordReset } from "./rotation-password-reset-prompt.js";
import { VaultTipContext } from "./VaultSetupTip.js";

installDoublePorts();

function setPlan(approved: string[]) {
  const snapshot = { ...double.getSnapshot(), plan: planWith(approved) };
  Object.assign(capabilityPorts, {
    CAPABILITY_CATALOG,
    compositionStore: { ...double, getSnapshot: () => snapshot },
  });
}

let restore: (() => void) | undefined;
function enableReset(
  evaluateReadiness: PasswordResetVaultUiSeams["evaluateReadiness"],
) {
  setPlan(["ai.password-reset"]);
  restore = installPasswordResetVaultUi({
    subscribeRuns: () => () => undefined,
    runPhaseFor: () => null,
    evaluateReadiness,
  });
}

function renderPanel(item: VaultItem, scope = "personal") {
  return render(
    <MemoryRouter>
      <RotationPanel item={item} scope={scope} />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  clearRotationQueue();
  clearNotices();
  setPlan([]);
  vi.stubGlobal("LanguageModel", { availability: async () => "unavailable" });
});
afterEach(() => {
  cleanup();
  restore?.();
  restore = undefined;
  resetConnectRoadSeams();
  rotationSeams.relay = null;
  clearRotationQueue();
  vi.unstubAllGlobals();
});

function account() {
  const item = createItem("account", "Private mail");
  item.uris = [{ id: "u1", uri: "https://mail.example.test", match: "domain" }];
  return item;
}

describe("RotationPanel", () => {
  it("keeps one setup notice, updates its destination and preserves unrelated alerts", () => {
    const existing = setStatusNotice({
      id: "unrelated",
      tone: "warn",
      title: "Service",
      body: "Offline",
    });
    const runtime = { ok: false, reason: "runtime" } as const;
    const plan = planWith(["ai.password-reset", "connectors.external"]);
    const destination = () =>
      listNotices().find((n) => n.id !== existing.id)?.open?.to;
    promptConfigurePasswordReset(runtime, planWith(["ai.password-reset"]));
    expect(destination()).toBe(
      "/settings/features/connections?setup=password-reset",
    );
    connectRoadSeams.pagesOpen = () => true;
    promptConfigurePasswordReset(runtime, plan);
    promptConfigurePasswordReset(runtime, plan);
    expect(listNotices()).toHaveLength(2);
    expect(destination()).toBe(
      "/settings/integrations#integration-password-reset",
    );
    promptConfigurePasswordReset({ ok: false, reason: "model" }, plan);
    expect(destination()).toBe(
      "/settings/features/ai/support.local-ai?setup=password-reset",
    );
    promptConfigurePasswordReset(
      { ok: false, reason: "feature-off" },
      planWith([], new Map([["ai.password-reset", { permitted: false }]])),
    );
    expect(destination()).toBeUndefined();
    promptConfigurePasswordReset({ ok: true }, plan);
    expect(listNotices()).toEqual([existing]);
  });

  it("enables a thirty-day automatic schedule for an account", () => {
    renderPanel(account());
    expect(screen.getByText(/On · every 30 days/u)).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "Automatic rotation" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("explains rotation and that nothing changes it while password reset is off", () => {
    renderPanel(account());
    expect(screen.getByText(/swaps this password for a new one/u)).toBeTruthy();
    expect(screen.getByText(/Password reset is off/u)).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Turn on password reset" })
        .getAttribute("href"),
    ).toBe("/settings/features/password-reset");
  });

  it("keeps setup available after an update without a visible suggestion", () => {
    render(
      <MemoryRouter>
        <VaultTipContext.Provider
          value={{ action: "updated", offer: () => {} }}
        >
          <RotationPanel item={account()} scope="personal" />
        </VaultTipContext.Provider>
      </MemoryRouter>,
    );
    expect(screen.getByText(/Password reset is off/u)).toBeTruthy();
    const setup = screen.getByRole("link", { name: "Turn on password reset" });
    expect(setup.getAttribute("href")).toBe(
      "/settings/features/password-reset",
    );
  });

  it("says what is still missing when password reset is on but not ready", async () => {
    enableReset(async () => ({ ok: false, reason: "runtime" }));
    renderPanel(account());
    expect(await screen.findByText(/needs a remote browser/u)).toBeTruthy();
    expect(screen.queryByText(/Password reset changes it/u)).toBeNull();
    expect(
      screen.getByRole("link", { name: /remote browser/ }).getAttribute("href"),
    ).toBe("/settings/features/connections?setup=password-reset");
  });

  it("reads readiness again when the module installs its seam after mount", async () => {
    setPlan(["ai.password-reset"]);
    renderPanel(account());
    expect(await screen.findByText(/Password reset isn’t ready/u)).toBeTruthy();
    let changed = () => {};
    let inProgress = false;
    act(() => {
      restore = installPasswordResetVaultUi({
        subscribeRuns: (listener) => {
          changed = listener;
          return () => {};
        },
        runPhaseFor: () => (inProgress ? "in-progress" : null),
        evaluateReadiness: async () => ({ ok: true }),
      });
    });
    expect(await screen.findByText(/Password reset changes it/u)).toBeTruthy();
    inProgress = true;
    act(() => changed());
    expect(screen.getByText(/Password reset in progress/u)).toBeTruthy();
    expect(
      screen.queryByRole("link", { name: /password reset|runtime|model/iu }),
    ).toBeNull();
  });

  it("prompts to configure password reset when the capability is off", async () => {
    renderPanel(account());
    await userEvent.click(
      screen.getByRole("button", { name: /Request password rotation/i }),
    );
    expect(loadRotationEvents()).toHaveLength(0);
    const notices = listNotices();
    expect(notices).toHaveLength(1);
    expect(notices[0]?.title).toBe("Password reset");
    expect(notices[0]?.open).toEqual({
      label: "Settings",
      to: "/settings/features/password-reset",
    });
    expect(notices[0]?.body).toContain("remote browser");
  });

  it("never queues an unapproved change or loops back to model setup", async () => {
    enableReset(async () => ({ ok: false, reason: "approval" }));
    renderPanel(account());
    expect(
      await screen.findByText(/permission to start automatic password changes/),
    ).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: /Request password rotation/i }),
    );
    expect(loadRotationEvents()).toHaveLength(0);
    expect(listNotices()[0]?.body).toContain(
      "permission to start automatic password changes",
    );
    expect(listNotices()[0]?.open).toBeUndefined();
  });

  it("queues a manual rotation when configured and says out of sync without a relay", async () => {
    enableReset(async () => ({ ok: true }));
    renderPanel(account());
    await userEvent.click(
      screen.getByRole("button", { name: /Request password rotation/i }),
    );
    expect(loadRotationEvents()).toHaveLength(1);
    expect(await screen.findByText(/Out of sync/u)).toBeTruthy();
    expect(listNotices()).toHaveLength(0);
  });

  it("directs card changes to the issuer without offering a password or queueing a request", () => {
    renderPanel(createItem("card", "Test card"));
    expect(screen.getByText(/contact your card issuer/u)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(loadRotationEvents()).toHaveLength(0);
  });

  it("queues a manual request without changing the saved value", async () => {
    const item = createItem("secret", "Service secret");
    const original = structuredClone(item);
    renderPanel(item);
    expect(screen.getByText(/replaces this secret/u)).toBeTruthy();
    expect(screen.getByText(/does not generate a new value/u)).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: "Request rotation" }),
    );
    expect(await screen.findByText(/Out of sync/u)).toBeTruthy();
    expect(loadRotationEvents()).toHaveLength(1);
    expect(item).toEqual(original);
  });

  it("does not say a relay is missing when a configured relay rejects a request", async () => {
    rotationSeams.relay = async () => ({ ok: false, detail: "Not accepted" });
    renderPanel(createItem("secret", "Service secret"));
    await userEvent.click(
      screen.getByRole("button", { name: "Request rotation" }),
    );
    expect(
      await screen.findByText(
        "Out of sync — rotation is pending and may retry.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/no relay is configured/iu)).toBeNull();
  });

  it("offers to add a website instead of requesting an unavailable rotation", () => {
    const item = createItem("account", "Private mail");
    renderPanel(item);
    expect(
      screen.getByText(/Add a website address starting with https/u),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Add website" }).getAttribute("href"),
    ).toBe(`/vault/${item.id}/edit`);
    expect(
      screen.queryByRole("button", { name: "Automatic rotation" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Request password rotation" }),
    ).toBeNull();
  });

  it("clears its failed request notice when the vault panel unmounts", async () => {
    const item = createItem("secret", "Service secret");
    const failQueue = vi
      .spyOn(rotationRelay, "processRotationQueue")
      .mockRejectedValueOnce(new Error("Test queue failure"));
    try {
      const panel = renderPanel(item);
      await userEvent.click(
        screen.getByRole("button", { name: "Request rotation" }),
      );
      expect(listNotices().map((notice) => notice.body)).toContain(
        "Rotation is queued and may retry. Its status could not be confirmed.",
      );
      expect(
        screen.getByRole("img", {
          name: "Rotation is queued and may retry. Its status could not be confirmed.",
        }),
      ).toBeTruthy();
      expect(loadRotationEvents()).toHaveLength(1);
      expect(screen.queryByText(/Rotation queued/u)).toBeNull();
      panel.unmount();
      expect(listNotices()).toHaveLength(0);
    } finally {
      failQueue.mockRestore();
    }
  });

  it("reports a request that failed before it was queued", async () => {
    enableReset(async () => {
      throw new Error("Test readiness failure");
    });
    renderPanel(account());
    await userEvent.click(
      screen.getByRole("button", { name: "Request password rotation" }),
    );
    expect(
      await screen.findByRole("img", {
        name: "Could not start rotation. Try again.",
      }),
    ).toBeTruthy();
    expect(loadRotationEvents()).toHaveLength(0);
  });

  it("distinguishes an earlier pending rotation from a failed new request", async () => {
    const item = account();
    enqueueManualRotation(item, "personal");
    enableReset(async () => {
      throw new Error("Test readiness failure");
    });
    renderPanel(item);
    await userEvent.click(
      screen.getByRole("button", { name: "Request password rotation" }),
    );
    expect(
      await screen.findByRole("img", {
        name: "Could not start this request. An earlier rotation is still pending.",
      }),
    ).toBeTruthy();
    expect(loadRotationEvents()).toHaveLength(1);
  });

  it("does not claim a rotation failed to start after its queue status is lost", async () => {
    const failAfterQueue = vi
      .spyOn(rotationRelay, "processRotationQueue")
      .mockImplementationOnce(async () => {
        clearRotationQueue();
        throw new Error("Test queue failure");
      });
    try {
      renderPanel(createItem("secret", "Service secret"));
      await userEvent.click(
        screen.getByRole("button", { name: "Request rotation" }),
      );
      expect(
        await screen.findByRole("img", {
          name: "Could not confirm the rotation status. Check before trying again.",
        }),
      ).toBeTruthy();
    } finally {
      failAfterQueue.mockRestore();
    }
  });

  it("draws nothing for a type without a generator", () => {
    renderPanel(createItem("note", "Memo"));
    expect(screen.queryByRole("heading", { name: "Rotation" })).toBeNull();
  });

  it.each([account(), createItem("secret", "Service secret")])(
    "offers editing without rotation or setup checks for a guest $kind",
    (item) => {
      const evaluate = vi.fn();
      enableReset(evaluate);
      renderPanel(item, "");
      expect(
        screen
          .getByRole("link", { name: "Edit to generate" })
          .getAttribute("href"),
      ).toBe(`/vault/${item.id}/edit`);
      expect(screen.queryByText(/test|synthetic/iu)).toBeNull();
      expect(screen.queryByRole("button")).toBeNull();
      expect(evaluate).not.toHaveBeenCalled();
      expect(loadRotationEvents()).toHaveLength(0);
    },
  );
});
