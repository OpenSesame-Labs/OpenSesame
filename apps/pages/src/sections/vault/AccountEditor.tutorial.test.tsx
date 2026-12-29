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
  installEditorHarness,
  open,
  saveItem,
} from "./item-editor-render.test-support.js";

describe("account tutorial validation", () => {
  installEditorHarness();
  it("enables tutorial progress only for nonblank name and username values", async () => {
    open("/vault/new/account");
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
    open("/vault/new/account");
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
