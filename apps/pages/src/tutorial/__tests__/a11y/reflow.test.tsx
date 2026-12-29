/** @vitest-environment jsdom */
import {
  fakeAgentAlwaysUnavailable,
  fakeAgentAnswering,
} from "@opensesame/support-agent";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  TOURING,
  disposeSupport,
  launcher,
  mountSupport,
  openPanel,
  reachable,
  showQuestions,
  tabTo,
  tutorialCard,
  walkthrough,
} from "./harness.js";

afterEach(() => {
  disposeSupport();
  vi.unstubAllGlobals();
});

async function panel(answer = "Anything.") {
  const user = userEvent.setup();
  mountSupport({ agent: fakeAgentAnswering(answer) });
  const sheet = await openPanel(user);
  const query = within(sheet);
  const button = (name: string) => query.getByRole("button", { name });
  const field = () =>
    query.getByLabelText<HTMLInputElement>("Ask about this screen");
  return { user, sheet, query, button, field };
}

// jsdom checks structure and keyboard reachability. Measuring text wrapping
// or legibility at 320 CSS pixels and 400% zoom needs a browser.
describe("the panel at a narrow viewport", () => {
  it("drops no control when the window narrows to a phone", async () => {
    const { sheet, field, button } = await panel();
    const before = reachable(sheet);
    vi.stubGlobal("innerWidth", 320);
    window.dispatchEvent(new Event("resize"));
    expect(reachable(sheet)).toEqual(before);
    expect(field()).toBeTruthy();
    expect(button("Close")).toBeTruthy();
  });

  it("keeps the way out and the way in outside the region that scrolls", async () => {
    const { user, sheet, query, button, field } = await panel();
    const scrolling = sheet.querySelector(".sheet__body");
    if (!scrolling) throw new Error("the sheet has no scrolling body");
    for (const control of [button("Close"), field(), button("Ask")]) {
      expect(scrolling.contains(control)).toBe(false);
    }
    await showQuestions(user);
    const questions = query.getByRole("region", { name: "Questions" });
    expect(scrolling.contains(questions)).toBe(true);
  });

  it("leaves every control reachable after a 2,000-character unbroken answer", async () => {
    const token = "x".repeat(2000);
    const { user, query, button, field } = await panel(token);
    const input = await screen.findByLabelText<HTMLInputElement>(
      "Ask about this screen",
    );
    await waitFor(() => expect(input.disabled).toBe(false));
    await user.type(input, "say something long");
    await user.click(screen.getByRole("button", { name: "Ask" }));
    const answer = await query.findByText(token);
    expect(answer.className).toContain("support__text");
    await tabTo(user, button("Close"));
    await tabTo(user, field());
    await tabTo(user, button("Clear conversation"));
  });
});

describe("support dialog semantics", () => {
  it("names the launcher and says what it opens", async () => {
    mountSupport({ agent: fakeAgentAnswering("Anything.") });
    const affordance = launcher();
    expect(affordance.getAttribute("aria-haspopup")).toBe("dialog");
    expect(affordance.querySelector("[aria-hidden='true']")).not.toBeNull();
  });

  it("opens one modal dialog, named, headed and closable", async () => {
    const { sheet, query } = await panel();
    expect(screen.getAllByRole("dialog", { name: "Support" })).toHaveLength(1);
    expect(sheet.getAttribute("aria-modal")).toBe("true");
    expect(
      query.getByRole("heading", { level: 2, name: "Support" }),
    ).toBeTruthy();
    expect(query.getAllByRole("button", { name: "Close" })).toHaveLength(1);
    // This exact selector suspends the vault keymap behind the dialog.
    expect(
      document.querySelectorAll('[role="dialog"][aria-modal="true"]'),
    ).toHaveLength(1);
  });

  it("puts the scrim outside the dialog rather than inside its reading order", async () => {
    const { sheet } = await panel();
    const closers = screen.getAllByRole("button", { name: "Close" });
    const outside = closers.filter((node) => !sheet.contains(node));
    expect(outside).toHaveLength(1);
    expect(sheet.contains(outside[0] ?? sheet)).toBe(false);
  });

  it("labels every field programmatically, not by placeholder", async () => {
    const { field } = await panel();
    expect(field().tagName).toBe("INPUT");
    expect(field().id).toBeTruthy();
  });

  it("names each region of the sheet so it can be navigated by landmark", async () => {
    const { user, query, button } = await panel();
    const region = (name: string) => query.getByRole("region", { name });
    expect(region("Tutorials")).toBeTruthy();
    await showQuestions(user);
    expect(region("Questions")).toBeTruthy();
    // The live region must exist before the first announcement.
    const conversation = region("Conversation");
    expect(conversation.getAttribute("aria-live")).toBe("polite");
    expect(conversation.textContent).toBe("");
    await user.click(button("Where do I lock the vault?"));
    expect(
      await query.findByRole("region", { name: "Conversation" }),
    ).toBeTruthy();
  });

  it("never orders the sheet with a positive tabindex", async () => {
    const { sheet } = await panel();
    const controls = sheet.querySelectorAll<HTMLElement>("[tabindex]");
    expect([...controls].filter((node) => node.tabIndex > 0)).toEqual([]);
  });
  it("says a tutorial is live in the launcher's name, not only its colour", async () => {
    const user = userEvent.setup();
    mountSupport({
      agent: fakeAgentAlwaysUnavailable("no_local_model"),
      transport: "none",
      targets: ["shell.lock"],
    });
    await openPanel(user);
    await user.click(walkthrough("Lock the vault"));

    const live = await screen.findByRole("button", { name: TOURING });
    expect(live.getAttribute("title")).toBe(TOURING);
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Support" })).toBeNull(),
    );

    const card = await tutorialCard();
    expect(card.getAttribute("aria-modal")).toBe("false");
    expect(card.getAttribute("aria-labelledby")).toBeTruthy();
    expect(card.getAttribute("aria-describedby")).toBeTruthy();
    const title = document.getElementById(
      card.getAttribute("aria-labelledby") ?? "",
    );
    expect(title?.textContent).toBe("Tutorial: Lock the vault");

    await user.click(live);
    const sheet = await screen.findByRole("dialog", { name: "Support" });
    expect(
      within(sheet).queryByRole("region", { name: "Walkthrough in progress" }),
    ).toBeNull();
  });
});
