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

const pages = {
  gate: { route: "/unlock/door", title: "Front door", target: "unlock.setup" },
  setup: { route: "/setup", title: "Setup", target: "setup.finish" },
  vault: { route: "/vault", title: "Vault" },
};

function mount(page: keyof typeof pages, body = "A short walkthrough.") {
  const control = document.createElement("button");
  const host = document.createElement("div");
  document.body.append(control, host);
  if (page !== "gate") control.focus();
  if (page !== "vault") {
    host.dataset.firstVisitReturn = pages[page].target;
    vi.spyOn(targets, "resolveGuideTargetElement").mockReturnValue(
      page === "gate" ? control : null,
    );
  }
  const start = vi.fn();
  const dismiss = vi.fn();
  const close = vi.fn();
  const { route, title } = pages[page];
  const offer = { host, route, title, steps: 2, start, dismiss };
  render(<FirstVisitInlineOffer offer={offer} body={body} onClose={close} />);
  return { control, start, dismiss, close };
}

it.each([
  ["the actual gate control after an offer is dismissed", "gate"],
  ["the prior control when an offer has no specific target", "vault"],
  ["the prior control if the named target has gone away", "setup"],
] as const)("returns focus to %s", async (_, page) => {
  const { control, dismiss } = mount(page);
  await userEvent.click(screen.getByRole("button", { name: "Not now" }));
  expect(dismiss).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(control);
});

it("leaves the task focused until the user enters the tip and presses Escape", async () => {
  const { control, start, dismiss, close } = mount("vault", "2 steps");
  await userEvent.keyboard("{Escape}");
  expect(document.activeElement).toBe(control);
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
  expect(document.activeElement).toBe(control);
});
