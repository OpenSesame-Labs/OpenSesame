/** @vitest-environment jsdom */
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import {
  inputByLabel,
  installEditorVault,
  open as renderEditor,
  saveItem,
  savedItem,
} from "./item-editor-render.test-support.js";

describe("Account websites", () => {
  installEditorVault();

  it("adds, edits, and removes website addresses", async () => {
    renderEditor("/vault/new/account?uri=https://old.example.com");
    await userEvent.click(screen.getByRole("button", { name: /Add address/i }));
    const address = screen.getByLabelText("Address 2");
    await userEvent.type(address, "https://mail.example.com");
    await userEvent.selectOptions(
      screen.getByLabelText("Match rule 2"),
      "exact",
    );
    await userEvent.click(screen.getByLabelText("Remove address 1"));
    await userEvent.type(screen.getByLabelText(/^Name$/i), "Mail");
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    expect(savedItem()).toMatchObject({
      kind: "account",
      uris: [{ uri: "https://mail.example.com", match: "exact" }],
    });
  });
  it.each(["untouched", "blank", "removed"])(
    "saves all domains when the website is %s",
    async (state) => {
      renderEditor();
      const address = inputByLabel("Address 1");
      expect(document.activeElement).toBe(address);
      expect(address.placeholder).toBe("All domains");
      if (state === "blank") await userEvent.keyboard("   ");
      if (state === "removed") {
        await userEvent.keyboard("mail.example.com");
        await userEvent.click(screen.getByLabelText("Remove address 1"));
      }
      await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
      await waitFor(() => expect(saveItem).toHaveBeenCalled());
      expect(savedItem()).toMatchObject({
        kind: "account",
        uris: [{ uri: "*", match: "wildcard" }],
      });
    },
  );
  it("keeps an explicit never rule even without an address", async () => {
    renderEditor();
    await userEvent.selectOptions(
      screen.getByLabelText("Match rule 1"),
      "never",
    );
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    expect(savedItem()).toMatchObject({ uris: [{ uri: "*", match: "never" }] });
  });

  it("drops the empty default when a second address is supplied", async () => {
    renderEditor();
    await userEvent.click(screen.getByRole("button", { name: /Add address/i }));
    await userEvent.type(
      screen.getByLabelText("Address 2"),
      "https://mail.example.com",
    );
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    expect(savedItem()).toMatchObject({
      uris: [{ uri: "https://mail.example.com", match: "domain" }],
    });
  });
});
