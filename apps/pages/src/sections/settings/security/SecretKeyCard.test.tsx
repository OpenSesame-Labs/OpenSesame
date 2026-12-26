/** @vitest-environment jsdom */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const store = vi.hoisted(() => ({
  enrollPin: vi.fn(),
}));

import { vaultHooksSeams } from "../../../lib/vault/hooks.js";

const originalVaultHooksSeams = { ...vaultHooksSeams };
Object.assign(vaultHooksSeams, { useVaultStore: () => store });

import { PinSealRefused, SecretKeyCard } from "./SecretKeyCard.js";

const failures: unknown[] = [];
const run = vi.fn(async (action: () => Promise<void>) => {
  try {
    await action();
  } catch (caught) {
    failures.push(caught);
  }
});

function button(name: string) {
  return screen.getByRole<HTMLButtonElement>("button", { name });
}

/**
 * A PIN never seals the vault header (ADR 0180): the one card that could
 * enroll one refuses, however a caller reaches it. There is no password
 * card.
 */
describe("SecretKeyCard — the PIN", () => {
  beforeEach(() => {
    failures.length = 0;
    for (const fn of Object.values(store)) fn.mockReset();
    run.mockClear();
  });

  afterEach(() => {
    cleanup();
  });

  it("refuses to seal the vault header with a PIN", async () => {
    const onDone = vi.fn();
    render(
      <SecretKeyCard
        kind="pin"
        view="add"
        busy={false}
        run={run}
        onDone={onDone}
      />,
    );
    expect(button("Set PIN").disabled).toBe(true);
    await userEvent.type(screen.getByLabelText("PIN"), "48271639");
    await userEvent.type(screen.getByLabelText("Confirm PIN"), "48271639");
    await userEvent.click(button("Set PIN"));
    await waitFor(() => expect(failures).toHaveLength(1));
    expect(failures[0]).toBeInstanceOf(PinSealRefused);
    expect(store.enrollPin).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it("refuses to re-wrap a legacy PIN", async () => {
    const onDone = vi.fn();
    render(
      <SecretKeyCard
        kind="pin"
        view="change"
        busy={false}
        run={run}
        onDone={onDone}
      />,
    );
    await userEvent.type(screen.getByLabelText("New PIN"), "48271639");
    await userEvent.type(screen.getByLabelText("Confirm new PIN"), "48271639");
    await userEvent.click(button("Change PIN"));
    await waitFor(() => expect(failures).toHaveLength(1));
    expect(failures[0]).toBeInstanceOf(PinSealRefused);
    expect(store.enrollPin).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it("holds a PIN that does not match back", async () => {
    render(
      <SecretKeyCard
        kind="pin"
        view="add"
        busy={false}
        run={run}
        onDone={() => {}}
      />,
    );
    await userEvent.type(screen.getByLabelText("PIN"), "48271639");
    await userEvent.type(screen.getByLabelText("Confirm PIN"), "48271630");
    expect(button("Set PIN").disabled).toBe(true);
    expect(store.enrollPin).not.toHaveBeenCalled();
  });

  it("asks for no current value and offers no password", () => {
    render(
      <SecretKeyCard
        kind="pin"
        view="change"
        busy={false}
        run={run}
        onDone={() => {}}
      />,
    );
    expect(screen.getByText("Enrolled")).toBeTruthy();
    expect(screen.queryByLabelText("Current password")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Suggest a strong password" }),
    ).toBeNull();
  });
});

afterAll(() => {
  Object.assign(vaultHooksSeams, originalVaultHooksSeams);
});
