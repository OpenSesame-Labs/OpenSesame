/** @vitest-environment jsdom */
import { planWith } from "@opensesame/app-core/lib/capabilities/__tests__/plan-with.js";
import { CAPABILITY_CATALOG } from "@opensesame/app-core/lib/capabilities/catalog.js";
import { capabilityPorts } from "@opensesame/app-core/lib/configuration/capabilities-ports.js";
import { installDoublePorts } from "@opensesame/app-core/lib/configuration/doubles/test-support.js";
import {
  installPasswordResetVaultUi,
  passwordResetVaultUiSeams,
} from "@opensesame/app-core/lib/password-reset/vault-ui-seam.js";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ResetSetupCheck } from "./ResetSetupCheck.js";

installDoublePorts();
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderCheck() {
  Object.assign(capabilityPorts, { CAPABILITY_CATALOG });
  const plan = planWith(["ai.password-reset"]);
  render(
    <MemoryRouter>
      <ResetSetupCheck plan={plan} />
    </MemoryRouter>,
  );
  return screen.getByText("Remote browser and AI setup");
}

describe("a user-requested password reset setup check", () => {
  it.each([
    [
      "runtime",
      /remote browser/,
      "/settings/features/connections?setup=password-reset",
    ],
    [
      "model",
      /on-device model/,
      "/settings/features/ai/support.local-ai?setup=password-reset",
    ],
  ] as const)(
    "opens only the missing %s step on demand",
    async (reason, label, path) => {
      const check = vi
        .spyOn(passwordResetVaultUiSeams, "evaluateReadiness")
        .mockResolvedValue({ ok: false, reason });
      const summary = renderCheck();
      expect(check).not.toHaveBeenCalled();
      await userEvent.click(summary);
      const next = await screen.findByRole("link", { name: label });
      expect(next.getAttribute("href")).toBe(path);
      expect(check).toHaveBeenCalledTimes(1);
    },
  );

  it("explains missing permission without sending the user back through model setup", async () => {
    vi.spyOn(passwordResetVaultUiSeams, "evaluateReadiness").mockResolvedValue({
      ok: false,
      reason: "approval",
    });
    await userEvent.click(renderCheck());
    expect(
      await screen.findByText(/permission to start automatic password changes/),
    ).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText(/Ready\. Open a saved login/)).toBeNull();
  });

  it("refreshes an open check when password reset finishes starting", async () => {
    await userEvent.click(renderCheck());
    await screen.findByText(/isn’t ready yet/);
    let restore = () => {};
    act(() => {
      restore = installPasswordResetVaultUi({
        subscribeRuns: () => () => undefined,
        runPhaseFor: () => null,
        evaluateReadiness: async () => ({ ok: true }),
      });
    });
    try {
      expect(
        await screen.findByText(
          /open a saved login and select the circular arrow/i,
        ),
      ).toBeTruthy();
      expect(screen.queryByRole("link")).toBeNull();
    } finally {
      act(() => restore());
    }
  });

  it("can retry a failed check and keeps a ready setup free of links", async () => {
    const check = vi
      .spyOn(passwordResetVaultUiSeams, "evaluateReadiness")
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ ok: true });
    const summary = renderCheck();
    await userEvent.click(summary);
    await screen.findByRole("img", { name: /Could not check setup/ });
    await userEvent.click(summary);
    await waitFor(() =>
      expect(screen.queryByRole("img", { hidden: true })).toBeNull(),
    );
    expect(check).toHaveBeenCalledTimes(1);
    await userEvent.click(summary);
    expect(await screen.findByText(/Ready\. Open a saved login/)).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });
});
