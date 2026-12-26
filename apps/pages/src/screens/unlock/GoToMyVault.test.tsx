/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GoToMyVault, goToMyVaultDependencies } from "./Notes.js";

const originalDependencies = { ...goToMyVaultDependencies };

describe("GoToMyVault", () => {
  afterEach(() => {
    Object.assign(goToMyVaultDependencies, originalDependencies);
    cleanup();
  });

  it("reloads when the vault was made in another tab", () => {
    const reload = vi.fn();
    Object.assign(goToMyVaultDependencies, { reload });
    render(
      <GoToMyVault said="You already made a vault on this device, perhaps in another tab. Open that one instead." />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Go to my vault" }));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
