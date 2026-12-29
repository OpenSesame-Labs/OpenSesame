import { modelFixture } from "../auth-verification/model-fault.fixture.mjs";

const check = modelFixture("RovingTabs", {
  directory: import.meta.dirname,
  limitHeap: false,
  configuration: (invariant) =>
    `SPECIFICATION Spec\nCONSTANT MaxTabs = 4\nINVARIANT ${invariant}\n`,
});

check("right-arrow wraparound is reachable", "RightWrapUnreachable", /<Move/);
check(
  "moving right on a left arrow violates the keyboard contract",
  "LeftMovesBack",
  /<Move/,
  [
    'key = "left" -> IF focus = 0 THEN count - 1 ELSE focus - 1',
    'key = "left" -> IF focus = count - 1 THEN 0 ELSE focus + 1',
  ],
);
