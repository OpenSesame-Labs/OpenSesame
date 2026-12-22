/** @vitest-environment jsdom */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { version } from "../../../package.json";
import { ReleaseNotes } from "./ReleaseNotes.js";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stubViewport(stacked: boolean) {
  vi.stubGlobal(
    "matchMedia",
    (query: string): MediaQueryList => ({
      matches: stacked && query === "(max-width: 1099px)",
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => true),
    }),
  );
}

it("shows the newest release when requested on a wide screen", () => {
  stubViewport(false);
  render(<ReleaseNotes />);
  fireEvent.click(screen.getByRole("button", { name: /Release Notes/ }));
  expect(
    screen.getByRole("complementary", { name: "Release notes" }),
  ).toBeTruthy();
  const newestBtn = screen.getByRole("button", {
    name: `${version} Latest`,
  });
  const priorBtn = screen.getByRole("button", { name: "0.0.1" });
  expect(newestBtn.getAttribute("aria-expanded")).toBe("true");
  expect(priorBtn.getAttribute("aria-expanded")).toBe("false");

  expect(
    screen.getByRole("button", { name: /Release Notes/, expanded: true }),
  ).toBeTruthy();
  expect(screen.getByRole("heading", { level: 3, name: "Works" })).toBeTruthy();

  fireEvent.click(priorBtn);
  expect(priorBtn.getAttribute("aria-expanded")).toBe("true");
  expect(newestBtn.getAttribute("aria-expanded")).toBe("false");
});

it("starts collapsed on a stacked gate, toggles releases, and keeps at most one row expanded", () => {
  stubViewport(true);
  render(<ReleaseNotes />);
  fireEvent.click(screen.getByRole("button", { name: /Release Notes/ }));
  expect(
    screen.getByRole("complementary", { name: "Release notes" }),
  ).toBeTruthy();
  const newestBtn = screen.getByRole("button", {
    name: `${version} Latest`,
  });
  const priorBtn = screen.getByRole("button", { name: "0.0.1" });
  expect(newestBtn.getAttribute("aria-expanded")).toBe("false");
  expect(priorBtn.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByRole("heading", { name: "Works" })).toBeNull();

  fireEvent.click(newestBtn);
  expect(newestBtn.getAttribute("aria-expanded")).toBe("true");
  expect(priorBtn.getAttribute("aria-expanded")).toBe("false");
  const newestPanel = document.getElementById(
    newestBtn.getAttribute("aria-controls") ?? "",
  );
  if (!newestPanel) throw new Error("expected newest panel");
  expect(
    within(newestPanel).getByRole("heading", { name: "Works" }),
  ).toBeTruthy();
  expect(
    within(newestPanel).getByText(/Continue as guest, or sign in with Google/),
  ).toBeTruthy();

  fireEvent.click(priorBtn);
  expect(priorBtn.getAttribute("aria-expanded")).toBe("true");
  expect(newestBtn.getAttribute("aria-expanded")).toBe("false");
  expect(screen.getByText("Sealed vault on this device")).toBeTruthy();
  expect(
    screen.queryByText(/Continue as guest, or sign in with Google/),
  ).toBeNull();

  fireEvent.click(newestBtn);
  expect(newestBtn.getAttribute("aria-expanded")).toBe("true");
  expect(priorBtn.getAttribute("aria-expanded")).toBe("false");

  fireEvent.click(newestBtn);
  expect(newestBtn.getAttribute("aria-expanded")).toBe("false");
  expect(priorBtn.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByRole("heading", { name: "Works" })).toBeNull();
  expect(
    document.getElementById(newestBtn.getAttribute("aria-controls") ?? ""),
  ).toBeNull();

  fireEvent.click(priorBtn);
  fireEvent.click(priorBtn);
  expect(priorBtn.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByText("Sealed vault on this device")).toBeNull();

  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.queryByText(/ADR|Host|Vercel Connect|backend/i)).toBeNull();
});

it("keeps project navigation off the gate at every release layout", () => {
  for (const stacked of [false, true]) {
    stubViewport(stacked);
    render(<ReleaseNotes />);
    fireEvent.click(screen.getByRole("button", { name: /Release Notes/ }));
    expect(screen.queryByText("About this project")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    cleanup();
  }
});

it("advertises only completed behavior for the current release while preserving historical gaps", () => {
  stubViewport(false);
  render(<ReleaseNotes />);
  fireEvent.click(screen.getByRole("button", { name: /Release Notes/ }));

  expect(screen.queryByRole("heading", { name: "In progress" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "Known issues" })).toBeNull();
  expect(
    screen.getByText(
      "Link catalog connectors and review their grants and approval requests in Access",
    ),
  ).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "0.0.1" }));
  expect(
    screen.getByRole("heading", { level: 3, name: "In progress" }),
  ).toBeTruthy();
  expect(
    screen.getByRole("heading", { level: 3, name: "Known issues" }),
  ).toBeTruthy();
  expect(
    screen.getByText("Connections and GitHub backup still landing"),
  ).toBeTruthy();
});

it("keeps release history out of the way until requested", () => {
  // A host without matchMedia opens the newest release, as a wide screen does.
  vi.stubGlobal("matchMedia", undefined);
  render(<ReleaseNotes />);
  const key = screen.getByRole("button", {
    name: /Release Notes/,
    expanded: false,
  });
  expect(screen.queryByRole("heading", { name: "Works" })).toBeNull();
  fireEvent.click(key);
  expect(screen.getByRole("heading", { name: "Works" })).toBeTruthy();
  fireEvent.click(key);
  expect(screen.queryByRole("heading", { name: "Works" })).toBeNull();
});
