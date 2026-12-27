/** @vitest-environment jsdom */

/**
 * Every control in the sheet, driven by keys alone.
 *
 * Reaching a control with `.focus()` proves nothing about tab order, so each
 * flow below tabs to its control the way a person would and activates it with
 * Enter. The panel is a support surface: somebody using it is, by definition,
 * already stuck, and a control that only answers to a pointer is the worst
 * possible place to find that out.
 */

import {
  fakeAgentAlwaysUnavailable,
  fakeAgentAnswering,
  fakeAgentHanging,
} from "@opensesame/support-agent";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import {
  type TestUser,
  disposeSupport,
  launcher,
  mountSupport,
  openPanel,
  reachable,
  tabTo,
  walkthrough,
} from "./harness.js";

async function askByKeyboard(user: TestUser, question: string): Promise<void> {
  const field = await screen.findByLabelText<HTMLInputElement>(
    "Ask about this screen",
  );
  await waitFor(() => expect(field.disabled).toBe(false));
  await tabTo(user, field);
  await user.keyboard(question);
  // Implicit submission: the composer is a form, so Enter in the field sends
  // it. Nobody has to find the Ask button to ask a question.
  await user.keyboard("{Enter}");
}

afterEach(disposeSupport);

describe("keyboard operability", () => {
  it("opens and closes the sheet without a pointer", async () => {
    const user = userEvent.setup();
    mountSupport({ agent: fakeAgentAnswering("Anything.") });

    const affordance = launcher();
    await tabTo(user, affordance);
    await user.keyboard("{Enter}");
    const sheet = await screen.findByRole("dialog", { name: "Support" });

    const close = within(sheet).getByRole("button", { name: "Close" });
    await tabTo(user, close);
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Support" })).toBeNull(),
    );
    expect(document.activeElement).toBe(affordance);
  });

  it("asks and receives an answer with keys only", async () => {
    const user = userEvent.setup();
    mountSupport({
      agent: fakeAgentAnswering("The lock is on the statusline."),
    });
    await openPanel(user);
    await askByKeyboard(user, "where is the lock");

    expect(
      await screen.findByText("The lock is on the statusline."),
    ).toBeTruthy();
  });

  it("cancels a question in flight with keys only", async () => {
    const user = userEvent.setup();
    mountSupport({ agent: fakeAgentHanging() });
    await openPanel(user);
    await askByKeyboard(user, "something slow");

    const cancel = await screen.findByRole("button", { name: "Cancel" });
    await tabTo(user, cancel);
    await user.keyboard("{Enter}");

    expect(await screen.findByText("Stopped.")).toBeTruthy();
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull(),
    );
  });

  it("clears the conversation with keys only", async () => {
    const user = userEvent.setup();
    mountSupport({ agent: fakeAgentAnswering("Forgettable.") });
    await openPanel(user);
    await askByKeyboard(user, "a question");
    await screen.findByText("Forgettable.");

    const clear = screen.getByRole("button", { name: "Clear conversation" });
    await tabTo(user, clear);
    await user.keyboard("{Enter}");

    await waitFor(() => expect(screen.queryByText("Forgettable.")).toBeNull());
  });

  it("opens a written help topic with keys only, on a browser with no model", async () => {
    const user = userEvent.setup();
    mountSupport({
      agent: fakeAgentAlwaysUnavailable("no_local_model"),
      transport: "none",
    });
    const sheet = await openPanel(user);
    // A fresh panel opens on Tutorials: one arrow on the tab strip — keys
    // only, as this suite promises — brings the questions forward.
    await tabTo(user, within(sheet).getByRole("tab", { name: "Tutorials" }));
    await user.keyboard("{ArrowLeft}");

    const topic = within(sheet).getByRole("button", {
      name: "Where do I lock the vault?",
    });
    await tabTo(user, topic);
    await user.keyboard("{Enter}");

    expect(
      await screen.findByText(/Select Lock beside your profile/),
    ).toBeTruthy();
  });

  it("searches the written help and starts a walkthrough with keys only", async () => {
    const user = userEvent.setup();
    const harness = mountSupport({
      agent: fakeAgentAlwaysUnavailable("no_local_model"),
      transport: "none",
    });
    const sheet = await openPanel(user);
    // A fresh panel opens on Tutorials: one arrow on the tab strip — keys
    // only, as this suite promises — brings the questions forward.
    await tabTo(user, within(sheet).getByRole("tab", { name: "Tutorials" }));
    await user.keyboard("{ArrowLeft}");

    // With no model the one field searches the written help, live as you type.
    const search = within(sheet).getByLabelText("Search the written help");
    await tabTo(user, search);
    await user.keyboard("healthy");
    expect(
      await within(sheet).findByRole("button", {
        name: "How do I check my passwords?",
      }),
    ).toBeTruthy();

    const start = walkthrough("How do I check my passwords?");
    await tabTo(user, start);
    await user.keyboard("{Enter}");

    // The tutorial opens with the caret already on Next, so the whole walk —
    // the sentence, the screen it goes to, the closing card — is Enter.
    const next = await screen.findByRole("button", { name: /^Next/ });
    await waitFor(() => expect(document.activeElement).toBe(next));
    await user.keyboard("{Enter}");
    // The control is absent in this harness. Advance the fake clock through
    // its appearance grace period, then continue with the text-only step.
    await waitFor(() =>
      expect(
        document.querySelector(".coach")?.getAttribute("data-coach-step"),
      ).toBe("2"),
    );
    for (
      let i = 0;
      i < 3 &&
      document.querySelector(".coach")?.getAttribute("data-coach-status") !==
        "waiting";
      i++
    ) {
      await waitFor(() =>
        expect(harness.pendingGuideTimers()).toBeGreaterThan(0),
      );
      await act(async () => harness.advanceGuideClock(6000));
    }
    await waitFor(() =>
      expect(
        document.querySelector(".coach")?.getAttribute("data-coach-status"),
      ).toBe("waiting"),
    );
    expect(await screen.findByText(/not on screen/)).toBeTruthy();
    const second = await screen.findByRole("button", { name: /^Next/ });
    await waitFor(() => expect(document.activeElement).toBe(second));
    await user.keyboard("{Enter}");
    expect(
      await screen.findByText(
        "Change a weak or reused password on the website first. Then update the saved password in your vault.",
      ),
    ).toBeTruthy();
    const done = await screen.findByRole("button", { name: /^Done/ });
    await waitFor(() => expect(document.activeElement).toBe(done));
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: /^Tutorial:/ })).toBeNull(),
    );
  });

  it("reaches the project disclosure and each open link with keys", async () => {
    const user = userEvent.setup();
    mountSupport({ agent: fakeAgentAnswering("Anything.") });
    const sheet = await openPanel(user);
    const summary = within(sheet).getByText("About this project");
    const project = summary.closest("details");
    if (!project) throw new Error("Project navigation needs a disclosure");
    expect(project.open).toBe(false);
    await tabTo(user, summary);
    // jsdom does not implement Enter's native summary activation. The real
    // browser mobile walk tests Enter; a click opens it here for tab traversal.
    await user.click(summary);
    expect(project.open).toBe(true);
    const links = within(project).getAllByRole<HTMLAnchorElement>("link");
    expect(links).toHaveLength(10);
    for (const link of links) {
      await user.tab();
      expect(document.activeElement).toBe(link);
    }
  });

  it("offers nothing that only a pointer can use", async () => {
    const user = userEvent.setup();
    mountSupport({ agent: fakeAgentAnswering("Anything.") });
    const sheet = await openPanel(user);

    // Everything the trap can reach is a control the platform already makes
    // operable — no `div` wearing an onClick, no `role="button"` stand-in.
    const kinds = new Set(reachable(sheet).map((element) => element.tagName));
    expect([...kinds].sort()).toEqual(["BUTTON", "INPUT", "SELECT", "SUMMARY"]);
    const project = sheet.querySelector("details.support__project");
    expect(project).toBeInstanceOf(HTMLDetailsElement);
    if (!(project instanceof HTMLDetailsElement))
      throw new Error("Project navigation needs a native disclosure");
    const summary = project.querySelector("summary");
    expect(project.firstElementChild).toBe(summary);
    if (!summary) throw new Error("Project disclosure needs its summary");
    expect(summary.tagName).toBe("SUMMARY");
    expect(summary?.textContent).toBe("About this project");
    expect(summary?.getAttribute("tabindex")).toBe("0");
    expect(project.open).toBe(false);
    const links = [...project.querySelectorAll<HTMLAnchorElement>("a[href]")];
    expect(links).toHaveLength(10);
    expect(
      reachable(sheet).filter((element) => element.tagName === "A"),
    ).toEqual([]);
    for (const link of links) {
      expect(link.tagName).toBe("A");
      expect(link.getAttribute("href")).toMatch(/^https:\/\//);
      expect(link.tabIndex).toBe(0);
      expect(link.textContent?.trim()).not.toBe("");
    }
    expect(sheet.querySelectorAll('[role="button"]')).toHaveLength(0);
    expect(sheet.querySelectorAll("[onclick]")).toHaveLength(0);

    // And every one of them says what it is. A nameless button is a control
    // only a sighted pointer user can identify.
    expect(within(sheet).queryAllByRole("button", { name: "" })).toEqual([]);

    // The query above is worth nothing unless it can actually find one, so
    // put a nameless button in the sheet and watch it be caught.
    const anonymous = document.createElement("button");
    anonymous.type = "button";
    sheet.appendChild(anonymous);
    expect(within(sheet).queryAllByRole("button", { name: "" })).toEqual([
      anonymous,
    ]);
    anonymous.remove();
  });
});
