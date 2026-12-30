/** @vitest-environment jsdom */

/** The same Connections target can open from the rail, a keyboard jump or the phone drawer. */
import {
  duplicateGuideTargetMounts,
  resolveGuideTargetElement as resolve,
} from "@opensesame/app-core/tutorial/registry/targets.js";
import {
  fakeAgentAnswering,
  fakeAgentReplanning,
} from "@opensesame/support-agent";
import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  type Journey,
  TOURING,
  askSupport,
  countClicks,
  finishTutorial,
  nextStep,
  openSupport,
  renderJourney,
  resetJourney,
  stepOf,
  tutorialCard,
} from "./harness.jsx";

function connectionGuide(...steps: string[]) {
  return ["guide/1", 'goal "connection.create"', ...steps].join("\n");
}

function target(id: string) {
  const element = resolve(id);
  if (!element) throw new Error(`Missing guide target ${id}`);
  return element;
}

function expectFocus(journey: Journey, ...ids: string[]) {
  return waitFor(() => expect(journey.focused()).toEqual(ids));
}

async function finishConnection(journey: Journey) {
  await waitFor(async () => expect(await stepOf()).toBe("Complete"));
  await finishTutorial(journey.user);
  await waitFor(() => expect(journey.outcomes()).toHaveLength(1));
  expect(journey.outcomes()[0]).toEqual({
    kind: "completed",
    goal: "connection.create",
  });
}

/** Ends at the boundary: the person has to open Connections themselves. */
const POINT_AT_CONNECTIONS = connectionGuide(
  'say "A provider connection is approved once, over in Connections."',
  'focus "nav.connections" "Open Connections to begin." side=right',
  'wait target "nav.connections" event=activate timeout=30000',
);

/** Only nameable once the person is on Connections. */
const POINT_AT_THE_CATALOG = connectionGuide(
  'focus "connections.provider-picker" "Find the provider here — a name or a connector id both match." side=bottom',
  'wait target "connections.authorize" event=appear timeout=60000',
);

const ARRIVE_BY_ROUTE = connectionGuide(
  'focus "nav.connections" "Connections is the next stop. Open it however you like." side=right',
  'wait route "/connections" timeout=15000',
  'success "This is Connections. Adding one starts from the catalog."',
  "end",
);

afterEach(resetJourney);

const journeyOptions = { timeout: 20_000 };

describe(
  "adding a connection, one observation at a time",
  journeyOptions,
  () => {
    it("points at Connections, waits for the person, then replans from where they arrived", async () => {
      const firstAnswer =
        "Connections is where a provider connection is added.";
      const agent = fakeAgentReplanning([
        {
          answer: firstAnswer,
          guide: POINT_AT_CONNECTIONS,
        },
        {
          answer: "You are on Connections now. The catalog is where to start.",
          guide: POINT_AT_THE_CATALOG,
        },
      ]);
      const journey = renderJourney(agent);
      const { user } = journey;

      await openSupport(user);
      await askSupport(user, "How do I add a connection?");

      // The tutorial opens on its sentence; the pointing is the next step.
      await tutorialCard();
      expect(await stepOf()).toBe("Step 1 of 2");
      expect(journey.focused()).toEqual([]);
      await nextStep(user);
      await expectFocus(journey, "nav.connections");

      const railEntry = target("nav.connections");
      expect(railEntry.className).toContain("railtree__row");
      expect(journey.navigations()).toEqual([]);

      await user.click(railEntry);

      await finishConnection(journey);

      // Reopening preserves the transcript across route changes.
      await openSupport(user);
      expect(await screen.findByText(firstAnswer)).toBeTruthy();

      await askSupport(user, "I am on Connections now. What next?");

      // Only the second turn can name the newly mounted catalog.
      const asked = agent.calls();
      expect(asked).toHaveLength(2);
      const [opening, replan] = asked;
      const picker = "connections.provider-picker";
      expect(opening?.context.route).toBe("/vault");
      expect(opening?.context.targets.map((t) => t.id)).not.toContain(picker);
      expect(replan?.context.route).toBe("/connections");
      const catalog = replan?.context.targets.find((t) => t.id === picker);
      expect(catalog).toMatchObject({ mounted: true });
      expect(replan?.history.map((message) => message.role)).toEqual([
        "user",
        "assistant",
      ]);

      await tutorialCard();
      await expectFocus(journey, "nav.connections", picker);
      expect(resolve(picker)).toBe(
        screen.getByRole("combobox", { name: "Command" }),
      );
      // Still nothing navigated, and the second tutorial is on its step.
      expect(journey.navigations()).toEqual([]);
      expect(journey.outcomes()).toHaveLength(1);
      expect(await screen.findByRole("button", { name: TOURING })).toBeTruthy();
    });

    it("advances when the person arrives their own way, not when they take the highlight", async () => {
      const journey = renderJourney(
        fakeAgentReplanning([
          {
            answer: "Connections lists every provider this Host holds.",
            guide: ARRIVE_BY_ROUTE,
          },
        ]),
      );
      const { user } = journey;

      await openSupport(user);
      await askSupport(user, "Where do connections live?");
      await expectFocus(journey, "nav.connections");

      const railEntry = target("nav.connections");
      const clicksOnTheHighlight = countClicks(railEntry);

      // The keyboard jump reaches the route without clicking the highlight.
      await user.keyboard("gc");

      await finishConnection(journey);
      expect(clicksOnTheHighlight()).toBe(0);
      expect(journey.navigations()).toEqual([]);
      expect(journey.drawn().filter((call) => call.kind === "focus")).toEqual([
        {
          kind: "focus",
          target: "nav.connections",
          message: "Connections is the next stop. Open it however you like.",
          side: "right",
        },
      ]);

      await openSupport(user);
      expect(
        await screen.findByText(
          "This is Connections. Adding one starts from the catalog.",
        ),
      ).toBeTruthy();
    });
  },
);

const ANSWER = "Connections is behind the sections key at the top.";

const PHONE_GUIDE = connectionGuide(
  'focus "nav.menu" "Sections live behind here." side=bottom',
  'wait target "nav.menu" event=activate timeout=30000',
  'focus "nav.connections" "And Connections is in here." side=right',
  'wait target "nav.connections" event=activate timeout=30000',
  'success "This is Connections."',
  "end",
);

/** What `@media (max-width: 900px)` does to the rail. */
function narrowTheWindow(): void {
  const rail = document.querySelector<HTMLElement>(".rail");
  if (!rail) throw new Error("the shell rendered no rail to hide");
  rail.style.display = "none";
}

describe("support at phone width", journeyOptions, () => {
  it("points at the drawer once the rail is gone, and still gets there", async () => {
    const journey = renderJourney(fakeAgentAnswering(ANSWER, PHONE_GUIDE));
    const { user } = journey;
    const connections = "nav.connections";
    expect(target(connections).className).toContain("railtree__row");
    narrowTheWindow();

    // The rail is still mounted but only the drawer can offer a visible row.
    expect(resolve("nav.menu")).not.toBeNull();
    expect(resolve(connections)).toBeNull();
    expect(
      document.querySelector(".rail a[href='/connections']"),
    ).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Sections" }));
    expect(target(connections).className).toContain("drawer__row");
    expect(duplicateGuideTargetMounts()).toEqual([]);
    await user.keyboard("{Escape}");

    await openSupport(user);
    const composer = await screen.findByLabelText<HTMLInputElement>(
      "Ask about this screen",
    );
    await waitFor(() => expect(composer.disabled).toBe(false));
    await askSupport(user, "Where are connections on this phone?");

    await tutorialCard();
    await expectFocus(journey, "nav.menu");
    expect(journey.drawn().find((call) => call.kind === "focus")).toMatchObject(
      { target: "nav.menu" },
    );
    await user.click(target("nav.menu"));
    await expectFocus(journey, "nav.menu", connections);
    expect(await stepOf()).toBe("Step 2 of 2");
    await user.click(target(connections));
    await finishConnection(journey);

    expect(
      await screen.findByRole("combobox", { name: "Command" }),
    ).toBeTruthy();
    const reopened = within(await openSupport(user));
    expect(reopened.getByText(ANSWER)).toBeTruthy();
    expect(reopened.getByText("This is Connections.")).toBeTruthy();
  });
});
