/** @vitest-environment jsdom */
import {
  isReadyGuideTarget,
  subscribeGuideActivation,
} from "@opensesame/app-core/tutorial/registry/targets.js";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  input,
  inputByLabel,
  installEditorHarness,
  installEditorVault,
  open,
  saveItem,
  savedItem,
} from "./item-editor-render.test-support.js";

describe("Account websites", () => {
  installEditorVault();
  async function saveAccount() {
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
  }

  it("adds, edits, and removes website addresses", async () => {
    open("/vault/new/account?uri=https://old.example.com");
    await userEvent.click(screen.getByRole("button", { name: /Add address/i }));
    const address = screen.getByLabelText("Address 2");
    await userEvent.type(address, "https://mail.example.com");
    await userEvent.selectOptions(
      screen.getByLabelText("Match rule 2"),
      "exact",
    );
    await userEvent.click(screen.getByLabelText("Remove address 1"));
    await userEvent.type(screen.getByLabelText(/^Name$/i), "Mail");
    await saveAccount();
    expect(savedItem()).toMatchObject({
      kind: "account",
      uris: [{ uri: "https://mail.example.com", match: "exact" }],
    });
  });
  it.each(["untouched", "blank", "removed"])(
    "saves all domains when the website is %s",
    async (state) => {
      open();
      const address = inputByLabel("Address 1");
      expect(document.activeElement).toBe(address);
      expect(address.placeholder).toBe("All domains");
      if (state === "blank") await userEvent.keyboard("   ");
      if (state === "removed") {
        await userEvent.keyboard("mail.example.com");
        await userEvent.click(screen.getByLabelText("Remove address 1"));
      }
      await saveAccount();
      expect(savedItem()).toMatchObject({
        kind: "account",
        uris: [{ uri: "*", match: "wildcard" }],
      });
    },
  );
  it("keeps an explicit never rule even without an address", async () => {
    open();
    await userEvent.selectOptions(
      screen.getByLabelText("Match rule 1"),
      "never",
    );
    await saveAccount();
    expect(savedItem()).toMatchObject({ uris: [{ uri: "*", match: "never" }] });
  });

  it("drops the empty default when a second address is supplied", async () => {
    open();
    await userEvent.click(screen.getByRole("button", { name: /Add address/i }));
    await userEvent.type(
      screen.getByLabelText("Address 2"),
      "https://mail.example.com",
    );
    await saveAccount();
    expect(savedItem()).toMatchObject({
      uris: [{ uri: "https://mail.example.com", match: "domain" }],
    });
  });
});

describe("account tutorial validation", () => {
  installEditorHarness();
  it("enables tutorial progress only for nonblank name and username values", async () => {
    open();
    for (const [label, target] of [
      ["Name", "item.editor.name"],
      ["Username / ID", "item.editor.username"],
    ] as const) {
      const control = input(label);
      expect(isReadyGuideTarget(target)).toBe(false);
      await userEvent.type(control, "   ");
      expect(isReadyGuideTarget(target)).toBe(false);
      await userEvent.type(control, "example");
      expect(isReadyGuideTarget(target)).toBe(true);
      expect(document.activeElement).toBe(control);
      await userEvent.clear(control);
      expect(isReadyGuideTarget(target)).toBe(false);
    }
  });

  it("waits for a replacement password and a successful save", async () => {
    open();
    const saved = vi.fn();
    const stop = subscribeGuideActivation("item.editor.save", saved);
    try {
      expect(isReadyGuideTarget("item.editor.save")).toBe(false);
      await userEvent.type(input("Name"), "Example");
      const password = input("Password");
      await userEvent.clear(password);
      expect(isReadyGuideTarget("item.editor.save")).toBe(false);
      await userEvent.type(password, "practice");
      expect(isReadyGuideTarget("item.editor.save")).toBe(true);
      const save = screen.getByRole("button", { name: "Save item" });
      saveItem.mockRejectedValueOnce(new Error("Save failed"));
      await userEvent.click(save);
      await waitFor(() => expect(saveItem).toHaveBeenCalledOnce());
      expect(saved).not.toHaveBeenCalled();
      await userEvent.click(save);
      await waitFor(() => expect(saved).toHaveBeenCalledOnce());
    } finally {
      stop();
    }
  });
});
