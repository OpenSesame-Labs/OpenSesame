/** @vitest-environment jsdom */
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { installEditorHarness, open } from "./account-editor.test-support.js";

describe("account editor: optional fields", () => {
  installEditorHarness();

  it("Add notes reveals the notes field and focuses it", async () => {
    open("/vault/new/account");
    expect(screen.queryByLabelText("Notes")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Add notes" }));
    // The revealed field takes focus in the same commit, as the static
    // contract's tab-order walk measures in the production build.
    expect(document.activeElement).toBe(screen.getByLabelText("Notes"));
  });
});
