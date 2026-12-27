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
  const groups = useMemo(
    () => filterLibrary(tutorialLibrary(route, gate), query),
    [query, route, gate],
  );
  const [first, ...rest] = groups;
  const simplify = first?.id === "passwords" && !query.trim();
  return (
    <section className="support__library" aria-label="Tutorials">
      {groups.length === 0 ? (
        <output className="hint">No matching tutorials.</output>
      ) : null}
      <TutorialRows groups={simplify ? [first] : groups} support={support} />
      {simplify && rest.length > 0 ? (
        <details className="support__more">
          <summary>More tutorials</summary>
          <TutorialRows groups={rest} support={support} />
        </details>
      ) : null}
      <TutorialPreference id="support-guidance-mode" />
    </section>
  );
}

function TutorialRows({
  groups,
  support,
}: {
  groups: readonly TutorialGroup[];
  support: SupportController;
}) {
  return (
    <>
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
    </>
  );
}
