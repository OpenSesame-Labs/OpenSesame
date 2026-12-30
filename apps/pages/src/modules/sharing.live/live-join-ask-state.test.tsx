/** @vitest-environment jsdom */
import { deferred } from "@opensesame/app-core/lib/__tests__/deferred.js";
import type { LiveLink } from "@opensesame/app-core/lib/live/link.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { vaultHooksSeams } from "../../lib/vault/hooks.js";
import { clearJoinDraft, joinDraft, liveUiSeams } from "./live-hooks.js";
import { type VaultStatus, useAsk } from "./live-join-ask-state.js";
import { LiveJoinAskForm } from "./live-join-route-parts.js";

import type { JoinTrustFields } from "./live-join-trust.js";

const CHANGED = "This peer's key changed";
const BLOCKED: JoinTrustFields = {
  blocked: CHANGED,
  peerTrustSignal: "signal",
  unverifiedManual: false,
};
const link: LiveLink = {
  admission: "open",
  owner: "A".repeat(87),
  secret: "A".repeat(43),
  routes: null,
};
function showVault(status: VaultStatus) {
  vi.spyOn(vaultHooksSeams, "useVault").mockImplementation(() => ({
    ...vaultStore.getSnapshot(),
    status,
  }));
}

beforeEach(() => {
  clearJoinDraft();
  joinDraft.name = "  Alex  ";
});
afterEach(() => {
  cleanup();
  clearJoinDraft();
  vi.restoreAllMocks();
});

describe("the live join ask", () => {
  it("aborts the pending passkey when the join draft closes", async () => {
    const create = vi.spyOn(vaultStore, "createWithPasskey").mockImplementation(
      (signal) =>
        new Promise((_, reject) => {
          signal?.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        }),
    );
    const { result } = renderHook(() => useAsk(link, "empty"));
    await act(async () => {
      const pending = result.current.ask();
      const signal = create.mock.calls[0]?.[0];
      expect(signal?.aborted).toBe(false);
      clearJoinDraft();
      expect(signal?.aborted).toBe(true);
      await pending;
    });
    expect(joinDraft.failed).toBe("");
  });

  it("needs a name on an unlocked device", () => {
    const { result } = renderHook(() => useAsk(link, "unlocked"));
    expect(result.current.ready).toBe(true);
    expect(result.current.cleanedName).toBe("Alex");
    act(() => result.current.set.setName("   "));
    expect(result.current.ready).toBe(false);
    act(() => result.current.set.setName("Grace"));
    expect(result.current.ready).toBe(true);
  });

  it.each(["locked", "empty"] as const)(
    "needs no typed secret for a %s vault",
    (status) => {
      const { result } = renderHook(() => useAsk(link, status));
      expect(result.current.ready).toBe(true);
      expect(result.current.fields).not.toHaveProperty("password");
    },
  );

  it("asks only for an invite code on an invite link", () => {
    const { result, rerender } = renderHook(
      ({ held }: { held: LiveLink }) => useAsk(held, "unlocked"),
      { initialProps: { held: { ...link, admission: "invite" } } },
    );
    expect(result.current.needsCode).toBe(true);
    expect(result.current.ready).toBe(false);
    act(() => result.current.set.setCode("bcdf-ghjk"));
    expect(result.current.normalized).toBe("BCDF-GHJK");
    expect(result.current.ready).toBe(true);
    rerender({ held: { ...link, routes: "!" } });
    expect(result.current.link).toBeNull();
    expect(result.current.ready).toBe(false);
  });

  it("draws the vault setup on a new device with a visible reason", () => {
    showVault("empty");
    const form = within(render(<LiveJoinAskForm held={link} />).container);
    expect(form.getAllByRole("textbox").map((field) => field.id)).toEqual([
      "live-name",
      "live-note",
    ]);
    expect(form.queryByLabelText("Your vault password")).toBeNull();
    expect(form.getByText(/Create a passkey/)).toBeTruthy();
  });
});

function askKey(form: ReturnType<typeof within>) {
  return form.getByRole("button", { name: /^Ask to join/ });
}

/** Ask, mount the form again mid-ask, and let the check refuse the key. */
async function refusedAcrossRemount() {
  joinDraft.name = "Casey";
  joinDraft.peerTrust = "signal";
  showVault("unlocked");
  const pending = deferred<JoinTrustFields>();
  const check = vi
    .spyOn(liveUiSeams, "joinTrust")
    .mockReturnValueOnce(pending.promise)
    .mockImplementation(() => deferred<JoinTrustFields>().promise);
  const view = render(<LiveJoinAskForm key="before" held={link} />);
  fireEvent.click(askKey(within(view.container)));
  view.rerender(<LiveJoinAskForm key="after" held={link} />);
  await act(async () => pending.resolve(BLOCKED));
  return { form: within(view.container), checks: check.mock.calls };
}

it("keeps a changed key's mark and held Ask key on the form that mounts again", async () => {
  const { form, checks } = await refusedAcrossRemount();
  expect(form.getByRole("img", { name: CHANGED })).toBeTruthy();
  expect(askKey(form).hasAttribute("disabled")).toBe(true);
  expect(checks).toEqual([["signal"]]);
});

it("lets a new signal clear the mark, and the next ask checks the key again", async () => {
  const { form, checks } = await refusedAcrossRemount();
  fireEvent.change(form.getByLabelText("Verification code from owner"), {
    target: { value: "another signal" },
  });
  expect(form.queryByRole("img", { name: CHANGED })).toBeNull();
  fireEvent.click(askKey(form));
  expect(checks).toEqual([["signal"], ["another signal"]]);
});
