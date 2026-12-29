import { describe, expect, it } from "vitest";

import { mergedGuideGoals } from "./goals.js";

/** Every step that holds until a control is pressed, with what it points at. */
const presses = mergedGuideGoals().flatMap(({ id, guide }) => {
  let shown = "";
  return guide.split("\n").flatMap((line) => {
    const points = /^(?:focus|annotate) "([^"]+)"/.exec(line);
    if (points) shown = points[1] ?? "";
    if (line.startsWith("say ")) shown = "";
    const waits = /^wait target "([^"]+)" event=activate/.exec(line);
    return waits ? [{ id, shown, waits: waits[1] ?? "" }] : [];
  });
});

describe("a step that waits for a press", () => {
  it("never points at one control and waits for another", () => {
    expect(presses.length).toBeGreaterThan(20);
    expect(
      presses.filter(({ shown, waits }) => shown !== "" && shown !== waits),
    ).toEqual([]);
  });
});
