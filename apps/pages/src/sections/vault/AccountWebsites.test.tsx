/** @vitest-environment jsdom */
import { type LoginUri, newUri } from "@opensesame/vault-core";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { AccountWebsites } from "./AccountWebsites.js";

function Editor({ initial }: { initial: LoginUri }) {
  const [uris, setUris] = useState([initial]);
  return <AccountWebsites uris={uris} onChange={setUris} />;
}

afterEach(cleanup);

async function blurAddress(value: string, match: LoginUri["match"] = "domain") {
  render(<Editor initial={{ ...newUri(value), match }} />);
  const address = screen.getByLabelText("Address 1");
  await userEvent.click(address);
  await userEvent.tab();
  return address;
}

it("canonicalizes a query URL when the row is an address", async () => {
  const address = await blurAddress("HTTPS://WWW.Example.com/Path?Q=1");
  expect(address).toHaveProperty("value", "https://example.com/Path?Q=1");
});

it("keeps a wildcard question mark as written", async () => {
  const address = await blurAddress("ex?mple.com", "wildcard");
  expect(address).toHaveProperty("value", "ex?mple.com");
});

it("does not rewrite a pipe or caret pattern before the match rule is set", async () => {
  const pipe = await blurAddress("example.com/a|b");
  expect(pipe).toHaveProperty("value", "example.com/a|b");
  cleanup();
  const caret = await blurAddress("ex.com/^foo");
  expect(caret).toHaveProperty("value", "ex.com/^foo");
});

it("does not turn a bare star into a URL before the match rule is set", async () => {
  const address = await blurAddress("*");
  expect(address).toHaveProperty("value", "*");
});

it("marks address rows so the pending height stays off custom fields", () => {
  render(<Editor initial={newUri("https://example.com")} />);
  const row = screen.getByLabelText("Address 1").closest(".editor__uri");
  expect(row?.classList.contains("editor__uri--address")).toBe(true);
  expect(row?.classList.contains("editor__uri--pending")).toBe(false);
});

it("keeps the pending height through the layout read and the focus", async () => {
  render(<Editor initial={newUri("https://example.com")} />);
  const seen: string[] = [];
  const rect = HTMLElement.prototype.getBoundingClientRect;
  const focus = HTMLElement.prototype.focus;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      if (this.classList.contains("editor__uri--pending")) seen.push("read");
      return rect.call(this);
    },
  );
  vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (
    this: HTMLElement,
    options?: FocusOptions,
  ) {
    const row = this.closest(".editor__uri");
    if (row !== null) {
      seen.push(
        row.classList.contains("editor__uri--pending")
          ? "focus"
          : "focus-dropped",
      );
    }
    return focus.call(this, options);
  });
  try {
    await userEvent.click(screen.getByRole("button", { name: "Add address" }));
    const readAt = seen.indexOf("read");
    const focusAt = seen.indexOf("focus");
    expect(readAt).toBeGreaterThanOrEqual(0);
    expect(focusAt).toBeGreaterThan(readAt);
    expect(seen).not.toContain("focus-dropped");
    const added = screen.getByLabelText("Address 2").closest(".editor__uri");
    expect(added?.classList.contains("editor__uri--pending")).toBe(true);
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => resolve());
    });
    expect(added?.classList.contains("editor__uri--pending")).toBe(false);
  } finally {
    vi.restoreAllMocks();
  }
});
