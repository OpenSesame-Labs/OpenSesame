import { describe, expect, it } from "vitest";
import { lintFile } from "./design-lint.test-support.js";

/**
 * The word-verb rule, watched failing on the shapes that got through it.
 *
 * The first version read `<button\b([^>]*)>`, so the `>` of `() =>` ended the
 * tag and the face was never read; it read only JSX text, so `{busy ?
 * "Syncing…" : "Sync connectors"}` passed; and it knew fourteen verbs, so
 * "Rename" and "Review request" passed. Each case below is one of those.
 */

const lintVerb = (
  contents: string,
  path = "apps/pages/src/sections/access/Broken.tsx",
) => lintFile(path, contents);

describe("word-verb buttons fail design lint", () => {
  it.each([
    [
      "an arrow function in onClick",
      `<button type="button" className="btn btn--sm" onClick={(event) => select(event)}>Review request</button>`,
    ],
    [
      "a verb in a string literal",
      `<button type="button" className="btn">{busy ? "Syncing…" : "Sync connectors"}</button>`,
    ],
    ["a verb the old list missed", `<button type="button">Rename</button>`],
  ])("rejects %s", (_, source) => {
    const result = lintVerb(`${source}\n`);
    expect(result.code).toBe(1);
    expect(result.output).toContain("word-verb-button");
  });

  it.each([
    [
      "an icon key",
      `<button type="button" className="icon-btn" aria-label="Rename" title="Rename" onClick={() => rename()}><IconEdit /></button>`,
    ],
    [
      "a pressed toggle",
      `<button type="button" aria-pressed={on} onClick={() => set(true)}>Generate</button>`,
    ],
    [
      "a named choice",
      `<button type="button" className="btn btn--block choice" onClick={() => send()}>Email me a sign-in link</button>`,
    ],
  ])("accepts %s", (_, source) => {
    const result = lintVerb(`${source}\n`);
    expect(result.output).not.toContain("word-verb-button");
  });
});

describe("the notification dismissal exception", () => {
  const notice = "apps/pages/src/components/ToastStack.tsx";
  const dismiss = `<button type="button" className="btn notice-dismiss" aria-label="Dismiss notification: Saved">Dismiss</button>`;

  it("allows the labeled dismissal only in a notification surface", () => {
    for (const home of [
      notice,
      "apps/pages/src/components/InlineRecommendations.tsx",
      "apps/pages/src/components/StatusNoticeCard.tsx",
    ]) {
      expect(lintVerb(`${dismiss}\n`, home).output).not.toContain(
        "word-verb-button",
      );
    }
    expect(lintVerb(`${dismiss}\n`).output).toContain("word-verb-button");
  });

  it.each([
    `<button type="button" className="btn notice-dismiss">Dismiss</button>`,
    `<button type="button" className="btn notice-dismiss" aria-label="">Dismiss</button>`,
    `<button type="button" className="btn notice-dismiss" aria-label="Delete account">Dismiss</button>`,
    `<button type="button" className="btn notice-dismiss" aria-label="Dismiss notification: ">Dismiss</button>`,
    `<button type="button" className="btn notice-dismiss" aria-label="Delete">Delete</button>`,
    `<button type="button" className="btn" aria-label="Dismiss">Dismiss</button>`,
  ])("does not exempt other verb buttons: %s", (source) => {
    expect(lintVerb(`${source}\n`, notice).output).toContain(
      "word-verb-button",
    );
  });

  it("accepts the contextual template-literal names used by notifications", () => {
    const template =
      '<button className="btn notice-dismiss" aria-label={`Dismiss ${kind}: ${toast.title}`}>Dismiss</button>';
    const indexed =
      '<button className="btn notice-dismiss" aria-label={`Dismiss recommendation: ${items[0].title}`}>Dismiss</button>';
    expect(lintVerb(`${template}\n`, notice).output).not.toContain(
      "word-verb-button",
    );
    expect(lintVerb(`${indexed}\n`, notice).output).not.toContain(
      "word-verb-button",
    );
  });
});
