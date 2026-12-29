/** @vitest-environment jsdom */
import * as targets from "@opensesame/app-core/tutorial/registry/targets.js";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { capturingKeys } from "../../lib/keymap-targets.js";
import { FirstVisitInlineOffer } from "./FirstVisitInlineOffer.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

it("returns focus to the actual gate control after an offer is dismissed", async () => {
  const target = document.createElement("button");
  const host = document.createElement("div");
  host.dataset.firstVisitReturn = "unlock.setup";
  document.body.append(target, host);
  vi.spyOn(targets, "resolveGuideTargetElement").mockReturnValue(target);
  const dismiss = vi.fn();
  render(
    <FirstVisitInlineOffer
      offer={{
        host,
        route: "/unlock/door",
        title: "Front door",
        steps: 2,
        start: vi.fn(),
        dismiss,
      }}
      body="A short walkthrough."
      onClose={vi.fn()}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Not now" }));
  expect(dismiss).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(target);
});

it("returns focus to the prior control when an offer has no specific target", async () => {
  const target = document.createElement("button");
  const host = document.createElement("div");
  document.body.append(target, host);
  target.focus();
  render(
    <FirstVisitInlineOffer
      offer={{
        host,
        route: "/vault",
        title: "Vault",
        steps: 2,
        start: vi.fn(),
        dismiss: vi.fn(),
      }}
      body="A short walkthrough."
      onClose={vi.fn()}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Not now" }));
  expect(document.activeElement).toBe(target);
});

it("returns focus to the prior control if the named target has gone away", async () => {
  const prior = document.createElement("button");
  const host = document.createElement("div");
  host.dataset.firstVisitReturn = "setup.finish";
  document.body.append(prior, host);
  prior.focus();
  vi.spyOn(targets, "resolveGuideTargetElement").mockReturnValue(null);
  render(
    <FirstVisitInlineOffer
      offer={{
        host,
        route: "/setup",
        title: "Setup",
        steps: 2,
        start: vi.fn(),
        dismiss: vi.fn(),
      }}
      body="A short walkthrough."
      onClose={vi.fn()}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Not now" }));
  expect(document.activeElement).toBe(prior);
});

it("leaves the task focused until the user enters the tip and presses Escape", async () => {
  const prior = document.createElement("button");
  const host = document.createElement("div");
  document.body.append(prior, host);
  prior.focus();
  const dismiss = vi.fn();
  const start = vi.fn();
  const close = vi.fn();
  render(
    <FirstVisitInlineOffer
      offer={{
        host,
        route: "/vault",
        title: "Vault",
        steps: 2,
        start,
        dismiss,
      }}
      body="2 steps"
      onClose={close}
    />,
  );
  await userEvent.keyboard("{Escape}");
  expect(document.activeElement).toBe(prior);
  expect(dismiss).not.toHaveBeenCalled();
  await userEvent.tab();
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Start tutorial" }),
  );
  expect(capturingKeys(document.activeElement, "Escape")).toBe(true);
  expect(capturingKeys(document.activeElement, "Enter")).toBe(false);
  await userEvent.keyboard("{Escape}");
  expect(dismiss).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  expect(start).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(prior);
});
