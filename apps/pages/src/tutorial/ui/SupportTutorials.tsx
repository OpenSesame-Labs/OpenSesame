/**
 * The tutorial library: every walkthrough the product has, by what you want
 * to do, each one a replayable lesson.
 *
 * One row is one tutorial and starting it is the row's only action — the
 * title is the choice, the step count is its length, the glyph is its
 * direction. Replaying starts again, even after dismissing an offer.
 */

import {
  type TutorialGroup,
  tutorialLibrary,
} from "@opensesame/app-core/tutorial/registry/areas.js";
import { type ReactElement, useMemo } from "react";
import { IconPlay } from "../../components/Icons.js";
import type { SupportController } from "../session.js";
import { TutorialPreference } from "./TutorialPreference.js";
import { useTutorialGate } from "./use-tutorial-gate.js";

/** The library, narrowed to titles that contain `query` (blank keeps all). */
export function filterLibrary(
  groups: readonly TutorialGroup[],
  query: string,
): readonly TutorialGroup[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") return groups;
  return groups
    .map((group) => ({
      ...group,
      tutorials: group.tutorials.filter((entry) =>
        `${entry.goal.title} ${group.title}`.toLowerCase().includes(needle),
      ),
    }))
    .filter((group) => group.tutorials.length > 0);
}

/**
 * Where a new person starts, in the order a first run meets them: make a
 * first item, bring passwords in, keep a copy safe. Only tours this route
 * offers are named — the strip is drawn from the library itself, so it can
 * never promise a walkthrough the gate would refuse.
 */
const START_HERE = ["vault.item.create", "vault.import", "vault.export"];

export function SupportTutorials({
  query,
  route,
  support,
}: {
  query: string;
  route: string;
  support: SupportController;
}): ReactElement {
  // The one gate the Ask tab reads too: sections drawn, requirements held.
  const gate = useTutorialGate();
  const groups = useMemo(() => {
    const matches = filterLibrary(tutorialLibrary(route, gate), query);
    if (query.trim() !== "") return matches;
    const offered = new Map(
      matches.flatMap((group) =>
        group.tutorials.map((entry) => [entry.goal.id, entry] as const),
      ),
    );
    const first = START_HERE.flatMap((id) => offered.get(id) ?? []);
    if (first.length === 0) return matches;
    // Promote these rows instead of duplicating them. Speech users can
    // name a single control and Tab visits each walkthrough just once.
    return [
      { id: "featured", title: "Start here", tutorials: first },
      ...matches
        .map((group) => ({
          ...group,
          tutorials: group.tutorials.filter(
            ({ goal }) => !START_HERE.includes(goal.id),
          ),
        }))
        .filter((group) => group.tutorials.length > 0),
    ];
  }, [query, route, gate]);
  return (
    <section className="support__library" aria-label="Tutorials">
      <TutorialPreference id="support-guidance-mode" />
      {groups.length === 0 ? (
        <output className="hint">No matching tutorials.</output>
      ) : null}
      {groups.map((group) => (
        <div key={group.id} className="support__group">
          <h3 className="support__section-label">{group.title}</h3>
          <ul className="support__tutorials">
            {group.tutorials.map(({ goal, steps }) => (
              <li key={goal.id}>
                <button
                  type="button"
                  className="support__tutorial"
                  data-tutorial={goal.id}
                  onClick={() =>
                    void support.startGuide(goal.guide, "authored")
                  }
                >
                  <span className="support__tutorial-title">{goal.title}</span>
                  <span className="support__tutorial-steps">
                    {steps} {steps === 1 ? "step" : "steps"}
                  </span>
                  <IconPlay size={14} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
