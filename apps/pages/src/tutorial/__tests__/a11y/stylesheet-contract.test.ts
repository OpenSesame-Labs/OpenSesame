// Check selector scope and motion at source because jsdom has no CSS cascade.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  type CssRule,
  anchor,
  declarations,
  parseRules,
  reduced,
  ruleFor,
} from "./css-contract.js";

function readRules(path: string) {
  return parseRules(readFileSync(new URL(path, import.meta.url), "utf8"));
}
const supportRules = readRules("../../support.css");
const coachRules = readRules("../../coach/coach.css");
const appRules = readRules("../../../styles.css");

const SHARED_CONTROLS = [
  ".btn .btn--primary .btn--sm .btn--ghost .chip .go .go-row .go-verb",
  ".f__input .f__shell .icon-btn .note .hint .actions .sheet .scrim .sheet-layer",
].flatMap((group) => group.split(" "));
const BARE_ELEMENTS =
  "a button input select textarea progress output form section article p h2 html body * :root".split(
    " ",
  );

function checkScope(rules: readonly CssRule[], scope: string, owner: string) {
  const selectors = rules.flatMap((rule) => rule.selectors);
  it(`anchors every rule on the ${owner}'s own scope`, () => {
    expect(selectors.filter((s) => !anchor(s).includes(scope))).toEqual([]);
  });
  it("never anchors a rule on a shared control or a bare element", () => {
    for (const found of selectors.map(anchor)) {
      expect(SHARED_CONTROLS).not.toContain(found);
      expect(BARE_ELEMENTS).not.toContain(found);
    }
  });
}

function expectMotionReset(
  rules: readonly CssRule[],
  property: "animation" | "transition",
) {
  const moves =
    property === "animation"
      ? (value: string) => value !== "none"
      : (value: string) => /\b(top|left|width|height|transform)\b/.test(value);
  const active = rules
    .filter(
      (rule) => !reduced(rule) && declarations(rule, property).some(moves),
    )
    .flatMap((rule) => rule.selectors);
  const silenced = rules
    .filter(
      (rule) => reduced(rule) && declarations(rule, property).includes("none"),
    )
    .flatMap((rule) => rule.selectors);
  expect(active.length).toBeGreaterThan(0);
  expect(silenced).toEqual(expect.arrayContaining([...new Set(active)]));
}

describe("coach.css restyles only the tutorial card", () => {
  checkScope(coachRules, ".coach", "card");
  it("draws above the sheets and the launcher, and below nothing", () => {
    const layer = ruleFor(coachRules, ".coach");
    expect(Number(declarations(layer, "z-index")[0])).toBeGreaterThan(70);
  });
});

describe("coach.css and reduced motion", () => {
  it("lets the tutorial card glide, and stops every glide under reduced motion", () => {
    expectMotionReset(coachRules, "transition");
  });
  it("neutralises every animation it starts", () => {
    expectMotionReset(coachRules, "animation");
  });
});

describe("support.css restyles only the support panel", () => {
  it("pins the launcher to the same viewport corner on every screen", () => {
    const rule = ruleFor(supportRules, ".support-launch");
    expect(declarations(rule, "position")).toEqual(["fixed"]);
    expect(declarations(rule, "left")[0]).toMatch(/0\.85rem/);
    expect(declarations(rule, "bottom")[0]).toMatch(/0\.85rem/);
  });

  checkScope(supportRules, ".support", "panel");
  it("reaches a shared control only from inside the panel", () => {
    for (const selector of supportRules.flatMap((rule) => rule.selectors)) {
      if (
        SHARED_CONTROLS.some(
          (control) =>
            selector.includes(`${control} `) || selector.endsWith(control),
        )
      ) {
        expect(anchor(selector)).toContain(".support");
      }
    }
  });
});

describe("reduced motion", () => {
  it("neutralises every animation each stylesheet starts", () => {
    expectMotionReset(supportRules, "animation");
    expectMotionReset(coachRules, "animation");
  });
  it("moves nothing on a support transition, so a colour fade is all that is left", () => {
    const moving =
      "transform translate top left right bottom width height margin all".split(
        " ",
      );
    const transitions = supportRules
      .filter((rule) => !reduced(rule))
      .flatMap((rule) => declarations(rule, "transition"));
    expect(transitions.length).toBeGreaterThan(0);
    for (const value of transitions) {
      for (const property of moving)
        expect(value).not.toContain(`${property} `);
    }
  });
  it("leans on the app's own global reset for the sheet it borrows", () => {
    // The borrowed sheet gets its slide animation and reset from styles.css.
    const reset = ruleFor(appRules, "*", "prefers-reduced-motion: reduce");
    expect(reset.body).toContain("animation-duration");
    expect(reset.body).toContain("transition-duration");
    expect(reset.body).toContain("!important");
  });

  it("keeps a non-motion cue where the motion carried meaning", () => {
    // Dimming replaces the pending caret blink.
    const caret = ruleFor(
      supportRules,
      ".support__pending-read::after",
      "prefers-reduced-motion: reduce",
    );
    expect(declarations(caret, "animation")).toContain("none");
    expect(declarations(caret, "opacity")).toHaveLength(1);
  });
});

describe("the panel reflows rather than clipping", () => {
  it("never lets the sheet grow wider than the viewport", () => {
    const widths = supportRules
      .filter((rule) => rule.selectors.includes(".sheet.support"))
      .flatMap((rule) => declarations(rule, "width"));
    expect(widths.length).toBeGreaterThan(0);
    for (const width of widths) {
      // Either capped against the viewport or handed the whole of it.
      expect(width === "100%" || width.includes("100vw")).toBe(true);
    }
  });

  it("scrolls the body, so the head and the foot cannot be scrolled away", () => {
    const body = ruleFor(appRules, ".sheet__body");
    expect(declarations(body, "overflow-y")).toContain("auto");
    expect(declarations(body, "min-height")).toContain("0");
  });

  it("wraps model prose instead of pushing it out of the panel", () => {
    for (const selector of [".support__text", ".support__tutorial-title"]) {
      // `min-width: 0` is the half people forget: without it a grid or flex
      // child refuses to shrink and one long token wins the argument.
      expect(
        declarations(ruleFor(supportRules, selector), "min-width"),
      ).toContain("0");
    }
    const prose = ruleFor(supportRules, ".support__text");
    expect(declarations(prose, "overflow-wrap")).toContain("anywhere");
    expect(declarations(prose, "white-space")).toContain("pre-wrap");
  });

  it("gives the narrow layout a single column rather than a squeezed one", () => {
    const narrow = supportRules.filter((rule) =>
      rule.context.some((prelude) => prelude.includes("max-width: 900px")),
    );
    const selectors = narrow.flatMap((rule) => rule.selectors);
    expect(selectors).toContain(".sheet.support");
    expect(selectors).toContain(".support__line");
    // The speaker column is dropped at this width, not merely narrowed.
    expect(
      declarations(
        ruleFor(supportRules, ".support__line", "max-width: 900px"),
        "grid-template-columns",
      ),
    ).toEqual(["minmax(0, 1fr)"]);
  });
});
