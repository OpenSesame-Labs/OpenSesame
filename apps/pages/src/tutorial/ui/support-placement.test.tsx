/** @vitest-environment jsdom */
import { readFileSync } from "node:fs";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { Suspense, useState } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { SupportProvider } from "../session.js";
import {
  SupportLauncher,
  SupportPanelFallback,
  SupportSlot,
  SupportSlotProvider,
} from "./SupportLauncher.js";

afterEach(cleanup);

function Page({ unlocked }: { unlocked: boolean }) {
  return (
    <MemoryRouter>
      <SupportProvider>
        <SupportSlotProvider>
          {unlocked ? (
            <footer className="statusline">
              <SupportSlot />
            </footer>
          ) : null}
          <SupportLauncher />
        </SupportSlotProvider>
      </SupportProvider>
    </MemoryRouter>
  );
}

it("keeps exactly one support control through unlock and lock", () => {
  const view = render(<Page unlocked={false} />);
  expect(
    screen.getByRole("button", { name: "Support" }).closest("footer"),
  ).toBeNull();
  view.rerender(<Page unlocked />);
  expect(screen.getAllByRole("button", { name: "Support" })).toHaveLength(1);
  expect(
    screen.getByRole("button", { name: "Support" }).closest("footer"),
  ).not.toBeNull();
  view.rerender(<Page unlocked={false} />);
  expect(screen.getAllByRole("button", { name: "Support" })).toHaveLength(1);
  expect(
    screen.getByRole("button", { name: "Support" }).closest("footer"),
  ).toBeNull();
});

it("loads launcher styles before the lazy support panel opens", () => {
  const source = readFileSync("src/tutorial/ui/SupportLauncher.tsx", "utf8");
  expect(source).toContain('import "../support.css"');
});

describe("support statusline seating", () => {
  it("seats the mark in the statusline and leaves asking to the panel", () => {
    render(<Page unlocked />);
    const chrome = screen.getByRole("button", { name: "Support" });
    expect(chrome.closest(".statusline")).not.toBeNull();
    expect(chrome.className).toContain("support-launch--chrome");
    expect(screen.getAllByRole("button", { name: "Support" })).toHaveLength(1);
    // Support ask stays in the sheet. The statusline omnibox is CommandBar.
    expect(screen.queryByLabelText("Ask about this screen")).toBeNull();
    expect(screen.queryByPlaceholderText("Questions only")).toBeNull();
  });

  it("falls back to the overlay when the shell has no seat", () => {
    render(<Page unlocked={false} />);
    const mark = screen.getByRole("button", { name: "Support" });
    expect(mark.closest(".statusline")).toBeNull();
    expect(mark.className).not.toContain("support-launch--chrome");
  });
});

const pending = new Promise<never>(() => {});

function PendingPanel(): never {
  throw pending;
}

function LoadingHarness() {
  const [open, setOpen] = useState(true);
  return open ? (
    <Suspense fallback={<SupportPanelFallback close={() => setOpen(false)} />}>
      <PendingPanel />
    </Suspense>
  ) : null;
}

describe("SupportPanelFallback", () => {
  it("owns focus and immediate Escape while the lazy panel is unresolved", () => {
    render(<LoadingHarness />);
    const dialog = screen.getByRole("dialog", { name: "Support" });
    expect(dialog.getAttribute("aria-busy")).toBe("true");
    const close = within(dialog).getByRole("button", { name: "Close" });
    expect(document.activeElement).toBe(close);

    fireEvent.keyDown(close, { key: "Escape" });

    expect(screen.queryByRole("dialog", { name: "Support" })).toBeNull();
  });
});
