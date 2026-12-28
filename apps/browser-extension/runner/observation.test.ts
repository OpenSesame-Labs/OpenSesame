import { describe, expect, it, vi } from "vitest";
import { pageControl } from "./model-port";
import { modelLabel, stableObservation } from "./observation";
import { open, setup } from "./test-support/driver-rig";

describe("stable local observations", () => {
  it("waits for a missing control once and requires two matching snapshots", async () => {
    const read = vi
      .fn(
        async (): Promise<{ kind: string; label: string } | null> => ({
          kind: "button",
          label: "Save",
        }),
      )
      .mockResolvedValueOnce(null);
    const ready = vi.fn(async () => true);
    expect(await stableObservation(read, ready)).toEqual({
      kind: "button",
      label: "Save",
    });
    expect(ready).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(3);
  });
  it("stops on timeout, drift and an origin error", async () => {
    const missing = vi.fn(async () => null);
    expect(await stableObservation(missing, async () => false)).toBeNull();
    expect(missing).toHaveBeenCalledTimes(1);
    const ready = vi.fn(async () => true);
    let n = 0;
    expect(
      await stableObservation(async () => ({ approved: n++ }), ready),
    ).toBeNull();
    await expect(
      stableObservation(async () => {
        throw new Error("off_origin");
      }, ready),
    ).rejects.toThrow("off_origin");
    expect(ready).not.toHaveBeenCalled();
  });
  it("normalizes presentation only for inference and preserves length limits", () => {
    expect(modelLabel(" New\u00A0pass\u00ADword ")).toBe("New password");
    expect(modelLabel("Sign\u200Bout")).toBe("Sign out");
    expect(modelLabel("Ｆｏｏ")).toBe("Foo");
    const long = `${" ".repeat(202)}Save`;
    expect(modelLabel(long)).toBe(long);
  });
  it("does not write to an input relabeled after inference", async () => {
    const { pages, step } = await setup();
    await open(step);
    const el = pages.dom.window.document.querySelector("#new");
    el?.setAttribute("aria-label", "New pass\u00ADword");
    const field = pageControl(pages, "#new", "synthetic");
    expect((await field.observe())?.label).toBe("New password");
    el?.setAttribute("aria-label", "New password");
    expect(await field.fill()).toBe(false);
    expect(await pages.presence("#new", "synthetic")).toBe("absent");
  });
});

it("can observe a disabled login button but waits for validation before pressing", async () => {
  const { pages, step } = await setup();
  await open(step);
  const button = pages.dom.window.document.querySelector("#go");
  if (!button) throw new Error("missing button");
  button.setAttribute("disabled", "");
  const port = pageControl(pages, "#go");
  const observed = await port.observe();
  expect(observed?.kind).toBe("button");
  const pending = port.press(observed?.label ?? "");
  expect(pages.submitCount).toBe(0);
  button.removeAttribute("disabled");
  expect(await pending).toBe(true);
  expect(pages.submitCount).toBe(1);
});

it("does not press after the button changes during validation", async () => {
  const { pages, step } = await setup();
  await open(step);
  const button = pages.dom.window.document.querySelector("#go");
  if (!button) throw new Error("missing button");
  button.setAttribute("disabled", "");
  const port = pageControl(pages, "#go");
  const observed = await port.observe();
  const pending = port.press(observed?.label ?? "");
  button.textContent = "Cancel";
  button.removeAttribute("disabled");
  expect(await pending).toBe(false);
  expect(pages.submitCount).toBe(0);
});
