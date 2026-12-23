/** @vitest-environment jsdom */

import { anyDirtyEdit } from "@opensesame/app-core/lib/dirty-edit.js";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeVaultDependencies } from "../setup/apply-configuration.js";
import { CreateVaultForm, createVaultDependencies } from "./CreateVaultForm.js";

const original = { ...createVaultDependencies };
const originalMaking = { ...makeVaultDependencies };
const create = vi.fn<(password: string) => Promise<void>>();
const offerRecoveryKey = vi.fn();
const applyDefaults = vi.fn<() => Promise<"applied">>();
const completeSetup = vi.fn();
const reload = vi.fn();

const GOOD = "copper lantern meadow";

function type(password: string, confirm = password): void {
  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: password },
  });
  fireEvent.change(screen.getByLabelText("Type it again"), {
    target: { value: confirm },
  });
}

const press = () =>
  fireEvent.click(screen.getByRole("button", { name: "Create my vault" }));

beforeEach(() => {
  create.mockReset().mockResolvedValue(undefined);
  applyDefaults.mockReset().mockResolvedValue("applied");
  completeSetup.mockReset().mockResolvedValue(undefined);
  offerRecoveryKey.mockReset();
  Object.assign(createVaultDependencies, { create, reload });
  Object.assign(makeVaultDependencies, {
    applyDefaults,
    completeSetup,
    offerRecoveryKey,
    loadSetup: () => null,
  });
  render(
    <CreateVaultForm
      passwordRef={createRef()}
      disabled={false}
      onBusy={vi.fn()}
    />,
  );
});

afterEach(() => {
  cleanup();
  Object.assign(createVaultDependencies, original);
  Object.assign(makeVaultDependencies, originalMaking);
});

describe("the create form", () => {
  it("makes the vault with the usual features, then offers the recovery key", async () => {
    type(GOOD);
    press();
    await waitFor(() => expect(offerRecoveryKey).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledExactlyOnceWith(GOOD);
    expect(applyDefaults).toHaveBeenCalledTimes(1);
    expect(completeSetup).toHaveBeenCalledTimes(1);
  });

  it("keeps the features a person already chose", async () => {
    makeVaultDependencies.loadSetup = () => ({
      completedAt: new Date().toISOString(),
      ways: [],
      service: false,
      skipped: [],
      joined: false,
    });
    type(GOOD);
    press();
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(applyDefaults).not.toHaveBeenCalled();
  });

  it("still makes the vault when the usual features cannot be applied", async () => {
    applyDefaults.mockRejectedValueOnce(new Error("offline"));
    type(GOOD);
    press();
    await waitFor(() => expect(create).toHaveBeenCalledWith(GOOD));
  });

  it.each([
    ["nothing typed", "", "", "Password", /at least 12 characters/],
    ["a short one", "sunny", "sunny", "Password", /at least 12 characters/],
    [
      "one that is easy to guess",
      "aaaaaaaaaaaaaa",
      "aaaaaaaaaaaaaa",
      "Password",
      /too easy to guess/,
    ],
    ["two that differ", GOOD, `${GOOD}s`, "Type it again", /match|same/i],
  ])(
    "says what is wrong beside the field for %s",
    (_what, password, confirm, field, words) => {
      type(password, confirm);
      press();
      expect(create).not.toHaveBeenCalled();
      const input = screen.getByLabelText(field);
      expect(input.getAttribute("aria-invalid")).toBe("true");
      expect(document.activeElement).toBe(input);
      const said = document.getElementById(
        input.getAttribute("aria-describedby") ?? "",
      );
      expect(said?.textContent).toMatch(words);
    },
  );

  it("keeps what was typed and says why when the vault cannot be made", async () => {
    create.mockRejectedValueOnce(new Error("Storage is full"));
    type(GOOD);
    press();
    await waitFor(() =>
      expect(screen.getAllByText(/Storage is full/).length).toBeGreaterThan(0),
    );
    expect(screen.getByLabelText<HTMLInputElement>("Password").value).toBe(
      GOOD,
    );
    expect(offerRecoveryKey).not.toHaveBeenCalled();
    const button = screen.getByRole("button", { name: "Create my vault" });
    expect(button.hasAttribute("disabled")).toBe(false);
    // The fields went quiet and lost the caret; it is on the way to try again.
    expect(document.activeElement).toBe(button);
  });

  it("holds an app update until the recovery offer has taken over", async () => {
    let heldAtOffer = false;
    offerRecoveryKey.mockImplementation(() => {
      heldAtOffer = anyDirtyEdit();
    });
    type(GOOD);
    press();
    await waitFor(() => expect(offerRecoveryKey).toHaveBeenCalled());
    expect(heldAtOffer).toBe(true);
  });

  it("points at the vault another tab made", async () => {
    create.mockRejectedValueOnce(
      new Error(
        "A vault already exists in this scope. Unlock it before continuing.",
      ),
    );
    type(GOOD);
    press();
    fireEvent.click(
      await screen.findByRole("button", { name: "Go to my vault" }),
    );
    expect(screen.getAllByText(/already made a vault/).length).toBeGreaterThan(
      0,
    );
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("makes one vault for two quick presses", async () => {
    type(GOOD);
    const button = screen.getByRole("button", { name: "Create my vault" });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(offerRecoveryKey).toHaveBeenCalled());
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("shows both passwords at once, and hides them again", () => {
    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(screen.getByLabelText("Password").getAttribute("type")).toBe("text");
    expect(screen.getByLabelText("Type it again").getAttribute("type")).toBe(
      "text",
    );
    fireEvent.click(screen.getByRole("button", { name: "Hide password" }));
    expect(screen.getByLabelText("Password").getAttribute("type")).toBe(
      "password",
    );
  });
});
