/** @vitest-environment jsdom */
import { planWith } from "@opensesame/app-core/lib/capabilities/__tests__/plan-with.js";
import { CAPABILITY_CATALOG } from "@opensesame/app-core/lib/capabilities/catalog.js";
import { capabilityPorts } from "@opensesame/app-core/lib/configuration/capabilities-ports.js";
import {
  double,
  installDoublePorts,
} from "@opensesame/app-core/lib/configuration/doubles/test-support.js";
import { type JsonValue, overlapCast } from "@opensesame/os-domain";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SetupTipSession } from "../components/SetupTipSession.js";
import { vaultHooksSeams } from "../lib/vault/hooks.js";
import { SaveRequestScreen } from "./SaveRequestScreen.js";

const saveItem = vi.fn(async () => undefined);
const installItemTypeDefinition = vi.fn(async () => ({ ok: true }));
const original = { ...vaultHooksSeams };
installDoublePorts();

function encode(value: JsonValue): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

let opener: Window;

beforeEach(() => {
  const snapshot = { ...double.getSnapshot(), plan: planWith([]) };
  Object.assign(capabilityPorts, {
    CAPABILITY_CATALOG,
    compositionStore: { ...double, getSnapshot: () => snapshot },
  });
  Object.assign(vaultHooksSeams, {
    useVault: () => ({ status: "unlocked", tomb: "personal", prefs: {} }),
    useVaultStore: () => ({ saveItem, installItemTypeDefinition }),
  });
  saveItem.mockClear();
  installItemTypeDefinition.mockClear();
  opener = overlapCast({ postMessage: vi.fn() });
  Object.defineProperty(window, "opener", {
    configurable: true,
    value: opener,
  });
});

afterEach(() => {
  cleanup();
  Object.assign(vaultHooksSeams, original);
  Object.defineProperty(window, "opener", {
    configurable: true,
    value: null,
  });
});

describe("SaveRequestScreen", () => {
  it.each([
    ["login", "new-password", "back up"],
    ["credit-card", "cc-name", "spending"],
    ["login", "username", null],
  ] as const)(
    "handles a %s with %s after a failed write and a retry",
    async (itemType, autocomplete, offer) => {
      render(
        <MemoryRouter>
          <SetupTipSession>
            <SaveRequestScreen />
          </SetupTipSession>
        </MemoryRouter>,
      );
      const request = {
        title: "Example",
        fields: [
          { autocomplete, value: "site value" },
          ...(autocomplete === "new-password"
            ? [{ autocomplete: "current-password", value: "old login" }]
            : []),
        ],
      };
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            type: "opensesame.save.request",
            request: encode(request),
            itemType,
          },
          origin: "https://shop.example.test",
          source: opener,
        }),
      );
      const save = await screen.findByRole("button", { name: "Save" });
      if (autocomplete === "new-password") {
        expect(screen.queryByText("site value")).toBeNull();
        expect(screen.queryByText("old login")).toBeNull();
        expect(screen.getByText("Current Password · skipped")).toBeTruthy();
        expect(screen.getByText("New Password")).toBeTruthy();
      }
      saveItem.mockRejectedValueOnce(new Error("no storage"));
      await userEvent.click(save);
      expect(
        await screen.findByRole("img", { name: /could not be saved/ }),
      ).toBeTruthy();
      expect(screen.queryByRole("link")).toBeNull();
      expect(opener.postMessage).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: "opensesame.save.failed" }),
        "https://shop.example.test",
      );
      await userEvent.click(save);
      const open = await screen.findByRole("link", { name: "Open item" });
      expect(opener.postMessage).toHaveBeenLastCalledWith(
        expect.objectContaining({ type: "opensesame.save.saved" }),
        "https://shop.example.test",
      );
      expect(document.activeElement).toBe(open);
      if (offer)
        expect(screen.getAllByRole("link")[1]?.textContent).toContain(offer);
      else expect(screen.getAllByRole("link")).toEqual([open]);
      expect(
        screen.queryByRole("img", { name: /could not be saved/ }),
      ).toBeNull();
    },
  );

  it("offers a way back when the site replaces a request with unreadable data", async () => {
    render(
      <MemoryRouter>
        <SaveRequestScreen />
      </MemoryRouter>,
    );
    const send = (request: string) =>
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { type: "opensesame.save.request", request, itemType: "login" },
          origin: "https://shop.example.test",
          source: opener,
        }),
      );
    send(
      encode({
        title: "Earlier login",
        fields: [{ autocomplete: "username", value: "user" }],
      }),
    );
    expect(await screen.findByRole("button", { name: "Save" })).toBeTruthy();
    send("unreadable");
    const back = await screen.findByRole("link", { name: "Back to the vault" });
    expect(back.getAttribute("href")).toBe("/vault");
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByDisplayValue("Earlier login")).toBeNull();
    expect(saveItem).not.toHaveBeenCalled();
  });

  it("announces readiness, reviews a request and saves only after Save", async () => {
    render(
      <MemoryRouter>
        <SaveRequestScreen />
      </MemoryRouter>,
    );
    await waitFor(() =>
      expect(opener.postMessage).toHaveBeenCalledWith(
        { type: "opensesame.save.ready" },
        "*",
      ),
    );
    expect(saveItem).not.toHaveBeenCalled();

    const request = {
      title: "Example login",
      fields: [
        { autocomplete: "username", value: "ada@example.test" },
        { autocomplete: "current-password", value: "correct horse" },
      ],
    };
    window.dispatchEvent(
      new MessageEvent("message", {
        data: {
          type: "opensesame.save.request",
          request: encode(request),
          itemType: "login",
        },
        origin: "https://shop.example.test",
        source: opener,
      }),
    );

    expect(await screen.findByDisplayValue("Example login")).toBeTruthy();
    expect(screen.getByText("ada@example.test")).toBeTruthy();
    expect(screen.queryByText("correct horse")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: "Reveal Current Password" }),
    );
    expect(screen.getByText("correct horse")).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: "Hide Current Password" }),
    );
    expect(screen.queryByText("correct horse")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /^Save$/ }));
    await waitFor(() => expect(saveItem).toHaveBeenCalledTimes(1));
    expect(
      (await screen.findByRole("link", { name: "Open item" })).getAttribute(
        "href",
      ),
    ).toMatch(/^\/vault\//);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(opener.postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "opensesame.save.saved" }),
      "https://shop.example.test",
    );
  });
});
