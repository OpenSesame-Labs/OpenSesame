import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { lintFile, lintSections, root } from "./design-lint.test-support.js";

/**
 * The sheet rules, watched failing on the sheet that got through.
 *
 * "Reset this browser?" passed every design check and was still a
 * warning-washed card under a title it repeated, a kicker phrased as a
 * question, "Erase everything in this browser" painted across a red slab,
 * and a caption in the foot. Each case below is one piece of that sheet,
 * as it shipped; each must fail the lint by its own rule.
 */

const lintOne = (contents: string) =>
  lintFile("apps/pages/src/screens/unlock/Broken.tsx", contents);

/** The reset sheet's body, as it shipped. */
const SHIPPED_CARD = `<CeremonyShell
  ok={false}
  top="Everything this app keeps here"
  name="Reset this browser?"
  facts={[{ key: "Erased", value: "every vault, sign-in and setting" }]}
  primary={{
    label: "Erase everything in this browser",
    tone: "danger",
    busy,
    onClick: erase,
  }}
  secondary={{ label: "Keep it", onClick: onClose }}
/>`;

describe("the sheet that shipped fails design lint", () => {
  it.each([
    [
      "word-slot",
      "a verb passed through a prop onto a text button",
      `<button type="button" className="btn btn--danger" onClick={primary.onClick}>
  {primary.label}
</button>`,
    ],
    [
      "word-slot",
      "a label variable on a form's submit",
      `<button type="submit" className="btn btn--sm btn--primary">{submitLabel}</button>`,
    ],
    [
      "word-verb-button",
      "a verb in front of a template hole",
      `<button type="button" className="btn btn--primary">{busy ? "Checking…" : \`Add \${preset.label}\`}</button>`,
    ],
    [
      "sheet-caption",
      "a caption in the sheet's foot",
      `<div className="sheet__foot">
  <p className="hint">
    Copies outside this browser — a backup, another device — are not touched.
  </p>
</div>`,
    ],
    [
      "sheet-caption",
      "a line under the sheet's title",
      `<div className="sheet__head">
  <div className="sheet__grow">
    <h2>More</h2>
    <p>{summarize(connectors)}</p>
  </div>
</div>`,
    ],
    [
      "sheet-caption",
      "a foot handed to a sheet frame",
      `<CeremonySheet title="Delete a vault" mark={null} foot="Copies outside this browser are not touched." onClose={close}>
  <p>card</p>
</CeremonySheet>`,
    ],
    ["ask-is-not-alarm", "a warning wash on a question", SHIPPED_CARD],
    [
      "top-is-a-fact",
      "a kicker phrased as a question",
      `<CeremonyShell top="Delete this vault?" name={label} />`,
    ],
    [
      "title-said-once",
      "the card naming the sheet again",
      `<div role="dialog" aria-label="Reset this browser?">
  <h2>Reset this browser?</h2>
  ${SHIPPED_CARD}
</div>`,
    ],
  ])("%s: rejects %s", (rule, _, source) => {
    const result = lintOne(`${source}\n`);
    expect(result.code).toBe(1);
    expect(result.output).toContain(rule);
  });
});

describe("the shapes the contract asks for pass", () => {
  it.each([
    [
      "an ask on a plain card, its keys drawn by the shell",
      `<div role="dialog" aria-label="Reset this browser">
  <h2>Reset this browser</h2>
  <CeremonyShell
    name={origin}
    facts={[{ key: "After", value: "a first visit" }]}
    primary={{ label: "Erase this browser", tone: "danger", onClick: erase }}
    secondary={{ label: "Keep it", onClick: onClose }}
  />
</div>`,
    ],
    [
      "a fact as the top line",
      `<CeremonyShell ok top="Enrolled" name="Passkey" />`,
    ],
    [
      "a `.go` square with its verb beside it",
      `<div className="go-row">
  <button type="button" className="go" aria-label={label} title={label}><IconCheck /></button>
  <span className="go-verb" aria-hidden="true">{label}</span>
</div>`,
    ],
    [
      "a provider named as the thing chosen",
      `<button type="button" className="btn choice signin__social">{children}</button>`,
    ],
    [
      "a sheet whose foot is a composer, not a caption",
      `<div className="sheet__foot">
  <SupportComposer query={query} onQueryChange={setQuery} />
</div>`,
    ],
  ])("accepts %s", (_, source) => {
    const result = lintOne(`${source}\n`);
    expect(result.output).not.toMatch(
      /word-slot|word-verb-button|sheet-caption|ask-is-not-alarm|top-is-a-fact|title-said-once/,
    );
  });
});

describe("an entrance that holds its transform fails design lint", () => {
  const lintCss = (css: string) =>
    lintFile("apps/pages/src/screens/broken.css", css);

  const SETTLE = `@keyframes settle {
  from { opacity: 0; transform: translateY(10px) scale(0.985); }
  to { opacity: 1; transform: none; }
}
@keyframes drain {
  from { transform: scaleX(1); }
  to { transform: scaleX(0); }
}
`;

  it("rejects the unlock card's `settle … both`, which trapped the reset sheet", () => {
    const result = lintCss(
      `${SETTLE}.unlock__card {\n  animation: settle 520ms var(--ease) both;\n}\n`,
    );
    expect(result.code).toBe(1);
    expect(result.output).toContain("animation-lets-go");
    expect(result.output).toContain("broken.css:10");
  });

  it("accepts an entrance that fills backwards, and a countdown held at its end", () => {
    const result = lintCss(
      `${SETTLE}.unlock__card {\n  animation: settle 520ms var(--ease) backwards;\n}\n.bar {\n  animation: drain 1s linear forwards;\n}\n`,
    );
    expect(result.output).not.toContain("animation-lets-go");
  });
});

/**
 * DESIGN.md § Shapes: there are no round corners. The rule resolves a radius
 * to pixels before it judges it, so these are the spellings that matter: the
 * ones that draw a pill or a disc however they are written, and the ones that
 * are sharp however they are written.
 *
 * Every case is a file in one throwaway tree and the lint sweeps that tree
 * once, because a process per case is what made this suite slow when CI runs
 * the whole workspace at once. A case passes or fails by whether the lint
 * named its own file.
 */

const css = (declaration: string) => `.thing { ${declaration} }\n`;

const ROUND: readonly (readonly [string, string])[] = [
  ["a circle", "border-radius: 50%;"],
  ["a pill", "border-radius: 999px;"],
  ["the retired pill token", "border-radius: var(--radius-pill);"],
  ["the old two-pixel scale", "border-radius: 2px;"],
  ["one pixel", "border-radius: 1px;"],
  ["a large radius", "border-radius: 8px;"],
  ["rem units", "border-radius: 0.5rem;"],
  ["half the size, in a calc", "border-radius: calc(var(--fab-size) / 2);"],
  ["one corner of four", "border-radius: 0 0 0 6px;"],
  ["a per-corner longhand", "border-top-left-radius: 12px;"],
  ["an elliptical radius", "border-radius: 2px / 50%;"],
  ["a token plus a pixel", "border-radius: calc(var(--radius) + 1px);"],
  ["a value it cannot resolve", "border-radius: var(--mystery);"],
  [
    "a clamp it cannot resolve",
    "border-radius: clamp(0px, 1vw, 8px) !important;",
  ],
];

const SHARP: readonly (readonly [string, string])[] = [
  ["none", "border-radius: 0;"],
  ["zero pixels", "border-radius: 0px;"],
  ["the radius token, which is zero", "border-radius: var(--radius);"],
  ["the large token, which is zero too", "border-radius: var(--radius-lg);"],
  ["a calc that comes to nothing", "border-radius: calc(var(--radius) - 2px);"],
  ["two sharp corners", "border-radius: var(--radius) var(--radius) 0 0;"],
  ["a longhand at zero", "border-top-left-radius: 0;"],
  ["inheriting", "border-radius: inherit;"],
];

/** The files in the tree, by the name each case is written under. */
const FILES = new Map<string, string>();
const caseFile = (kind: string, at: number) => `${kind}-${at}.css`;
ROUND.forEach(([, declaration], at) => {
  FILES.set(caseFile("round", at), css(declaration));
});
SHARP.forEach(([, declaration], at) => {
  FILES.set(caseFile("sharp", at), css(declaration));
});
FILES.set(
  "inline.tsx",
  `export const x = <div style={{ borderRadius: "50%" }} />;\n`,
);
FILES.set(
  "commented.css",
  `/* was border-radius: 50%; */\n${css("border-radius: 0;")}`,
);

let sweep: ReturnType<typeof lintSections>;
beforeAll(() => {
  sweep = lintSections(FILES);
});

const flagged = (file: string) => sweep.flagged(file, "no-round-corners");

describe("round corners fail design lint", () => {
  it("fails the sweep, and names the rule", () => {
    expect(sweep.code).toBe(1);
    expect(sweep.output).toContain("no-round-corners");
  });

  it.each(ROUND.map(([name], at) => [name, at] as const))(
    "rejects %s",
    (_, at) => {
      expect(flagged(caseFile("round", at))).toBe(true);
    },
  );

  it("rejects a round corner in an inline style, too", () => {
    expect(flagged("inline.tsx")).toBe(true);
  });

  it.each(SHARP.map(([name], at) => [name, at] as const))(
    "accepts %s",
    (_, at) => {
      expect(flagged(caseFile("sharp", at))).toBe(false);
    },
  );

  it("ignores a corner that is only described in a comment", () => {
    expect(flagged("commented.css")).toBe(false);
  });

  it("names nothing but the cases written to be round", () => {
    const named = sweep.output
      .split("\n")
      .filter((line) => line.includes("no-round-corners"))
      .map((line) => /sections\/([^:]+):/.exec(line)?.[1])
      .sort();
    const expected = [
      ...ROUND.map((_, at) => caseFile("round", at)),
      "inline.tsx",
    ].sort();
    expect(named).toEqual(expected);
  });

  it("knows the radius tokens the way styles.css defines them", () => {
    const styles = readFileSync(
      join(root, "apps/pages/src/styles.css"),
      "utf8",
    );
    expect(styles).toMatch(/--radius:\s*0;/);
    expect(styles).toMatch(/--radius-lg:\s*0;/);
    expect(styles).not.toMatch(/--radius-pill/);
  });

  it("keeps every corner square, with nothing on the ledger", () => {
    const ledger: Record<string, number> = JSON.parse(
      readFileSync(
        join(root, "tools/quality/design-radius-baseline.json"),
        "utf8",
      ),
    );
    expect(ledger).toEqual({});
  });
});
