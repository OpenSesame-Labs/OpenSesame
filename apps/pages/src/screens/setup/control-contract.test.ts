import { beforeAll, describe, expect, it } from "vitest";
import { lintFile, lintSections } from "./design-lint.test-support.js";

/**
 * A control is never red, a sheet has one way out, and a hint is a fact.
 *
 * "Reset this browser" shipped with a red bin on the erase key, a second X
 * beside the erase key ("Keep it") under the close key in the head, and round
 * corners on both. Each case below is one spelling of the first two; each must
 * fail the lint by its own rule, and the plain spellings must not.
 *
 * Every case is a file in one throwaway tree and the lint sweeps that tree
 * once; a case passes or fails by whether the lint named its own file.
 */

type Case = { rule: string; file: string; why: string; text: string };

const SHOULD_FAIL: readonly Case[] = [
  {
    rule: "word-verb-button",
    file: "misclassified.tsx",
    why: "a command disguised as a choice",
    text: `<button className="btn choice">Review</button>`,
  },
  {
    rule: "word-verb-button",
    file: "mode-class.tsx",
    why: "a destructive command disguised as a mode switch",
    text: `<button className="unlock__switch">Delete this vault</button>`,
  },
  {
    rule: "word-slot",
    file: "link-slot.tsx",
    why: "an action link painted from a prop",
    text: `<Link className="btn" to={to}>{action.label}</Link>`,
  },
  {
    rule: "icon-key-text",
    file: "key-text.tsx",
    why: "a prop on an icon key",
    text: `<IconKey label={act.label}><IconPower />{act.label}</IconKey>`,
  },
  {
    rule: "named-action",
    file: "tooltip.tsx",
    why: "a raw icon button without a tooltip",
    text: `<button className="icon-btn" aria-label="Edit"><IconEdit /></button>`,
  },
  {
    rule: "action-symbol",
    file: "wrong-action.tsx",
    why: "a generator symbol for an edit action",
    text: `<IconKey label="Edit"><IconRefresh /></IconKey>`,
  },
  {
    rule: "empty-detail-group",
    file: "empty.tsx",
    why: "a heading without content",
    text: `<section className="detail__group"><h2>Notes</h2></section>`,
  },
  {
    rule: "empty-detail-group",
    file: "hidden-fields.tsx",
    why: "an edit-only body with a permanent heading",
    text: `<section className="detail__group"><h2>Fields</h2>{isEditing && <Editor />}</section>`,
  },
  {
    rule: "empty-detail-group",
    file: "edit-shortcut.tsx",
    why: "a section with only an edit shortcut",
    text: `<section className="detail__group"><h2>Generator</h2><Link className="icon-btn" aria-label="Edit" title="Edit" to="/edit"><IconEdit /></Link></section>`,
  },
  {
    rule: "word-verb-button",
    file: "edit-link.tsx",
    why: "an edit instruction painted on a router link styled as a button",
    text: `<Link className="btn btn--sm" to="/edit">Edit to generate</Link>`,
  },
  {
    rule: "word-verb-button",
    file: "action-anchor.tsx",
    why: "an action painted on an anchor styled as a button",
    text: `<a className="btn" href="/export">Export</a>`,
  },
  {
    rule: "plain-language",
    file: "technical.tsx",
    why: "passkey internals on the page",
    text: `export const x = <p>Use a passkey with PRF.</p>;`,
  },
  {
    rule: "plain-language",
    file: "technical-label.tsx",
    why: "technical terms in a spoken label",
    text: `export const x = <button aria-label="Start WebAuthn" />;`,
  },
  {
    rule: "short-copy",
    file: "long.tsx",
    why: "a long paragraph across inline elements",
    text: `export const x = <p>${"word ".repeat(31)}<strong>two more</strong></p>;`,
  },
  {
    rule: "no-hint-caption",
    file: "hint-sentence.tsx",
    why: "a sentence of explainer prose under a field",
    text: `export const x = (
  <p className="hint">
    Whole hostname only, case-insensitive. *.example.com matches subdomains.
  </p>
);\n`,
  },
  {
    rule: "no-hint-caption",
    file: "hint-ternary.tsx",
    why: "explainer prose chosen by a ternary inside a hint",
    text: `export const x = (
  <span className="hint">{copied ? "Copied. Add it to your provider." : "Register this exact redirect URI."}</span>
);\n`,
  },
  {
    rule: "no-hint-caption",
    file: "hint-help-property.tsx",
    why: "a definition's help text drawn as a hint",
    text: `export const x = <p className="hint">{field.help}</p>;\n`,
  },
  {
    rule: "no-hint-caption",
    file: "hint-bem.tsx",
    why: "a block-scoped hint carrying a sentence",
    text: `export const x = <p className="account-switcher__hint">This organization has not configured SSO or SAML yet.</p>;\n`,
  },
  {
    rule: "no-hint-caption",
    file: "field-shell-hint.tsx",
    why: "a FieldShell given a hint line",
    text: `export const x = <FieldShell label="Token" value="" hint="Held in this tab only." />;\n`,
  },
  {
    rule: "no-danger-control",
    file: "danger-class.tsx",
    why: "a danger modifier on an icon key",
    text: `export const x = <button type="button" className="icon-btn icon-btn--danger" aria-label="Delete" title="Delete" />;\n`,
  },
  {
    rule: "no-danger-control",
    file: "danger-go.tsx",
    why: "a danger modifier on the terminal square",
    text: `export const x = <button type="button" className="go go--danger" aria-label="Erase" title="Erase" />;\n`,
  },
  {
    rule: "no-danger-control",
    file: "danger-css.css",
    why: "a stylesheet that defines a danger modifier",
    text: ".icon-btn--danger { background: none; }\n",
  },
  {
    rule: "no-control-error-ink",
    file: "go-red.css",
    why: "the terminal square in the error ink",
    text: ".go { background: var(--err); color: var(--err-ink); }\n",
  },
  {
    rule: "no-control-error-ink",
    file: "button-red.css",
    why: "a button's text in the error ink",
    text: ".panel button { color: var(--err); }\n",
  },
  {
    rule: "no-control-error-ink",
    file: "armed-red.css",
    why: "an armed key in the error ink",
    text: ".thing.is-armed { background: var(--err); }\n",
  },
  {
    rule: "no-control-error-ink",
    file: "mic-red.css",
    why: "a mic key held red while it listens",
    text: ".command-bar__mic.is-hot { color: var(--err); background: var(--err-wash); }\n",
  },
  {
    rule: "no-control-error-ink",
    file: "menu-red.css",
    why: "a danger menu entry's hover in the error ink inside a media query",
    text: "@media (hover: hover) {\n  .ctxmenu__item.is-danger:hover { color: var(--err); }\n}\n",
  },
  {
    rule: "one-way-out",
    file: "keep-key.tsx",
    why: "a Keep key beside the erase key",
    text: `export const x = (
  <CeremonyShell
    name="This browser"
    primary={{ label: "Erase this browser", tone: "danger", onClick: erase }}
    secondary={{ label: "Keep it", onClick: onClose }}
  />
);\n`,
  },
  {
    rule: "one-way-out",
    file: "not-now.tsx",
    why: "a Not now key that only leaves",
    text: `export const x = (
  <CeremonyShell
    name="Leave these"
    primary={{ label: "Leave them", onClick: go }}
    secondary={{ label: "Not now", onClick: () => flow.reset() }}
  />
);\n`,
  },
];

const SHOULD_PASS: readonly Case[] = [
  {
    rule: "action-symbol",
    file: "copy-feedback.tsx",
    why: "an action with success feedback",
    text: `<IconKey label="Copy password">{copied ? <IconCheck/> : <IconCopy/>}</IconKey>`,
  },
  {
    rule: "empty-detail-group",
    file: "data.tsx",
    why: "a populated group with an edit action",
    text: `<section className="detail__group"><h2>Websites</h2><FieldRow value={address}/><IconKey label="Edit"><IconEdit/></IconKey></section>`,
  },
  {
    rule: "word-verb-button",
    file: "named-tab.tsx",
    why: "a named choice in a tab list",
    text: `<button role="tab">Review</button>`,
  },
  {
    rule: "word-verb-button",
    file: "edit-icon.tsx",
    why: "an edit key with a named icon and a tooltip",
    text: `<Link className="icon-btn" aria-label="Edit" title="Edit" to="/edit"><IconEdit /></Link>`,
  },
  {
    rule: "plain-language",
    file: "passkey.tsx",
    why: "implementation terms confined to comments and identifiers",
    text: `// WebAuthn PRF
export const PRF = <p>Try another security key.</p>;`,
  },
  {
    rule: "no-hint-caption",
    file: "hint-fact.tsx",
    why: "a hint that states a dated fact",
    text: `export const x = <span className="hint">Enrolled {date}</span>;\n`,
  },
  {
    rule: "no-hint-caption",
    file: "hint-empty-state.tsx",
    why: "a short empty state",
    text: `export const x = <p className="hint">No receipts yet.</p>;\n`,
  },
  {
    rule: "no-hint-caption",
    file: "hint-data.tsx",
    why: "a hint that is a labelled value",
    text: `export const x = <p className="hint">Callback: {row.redirectUri}</p>;\n`,
  },
  {
    rule: "no-hint-caption",
    file: "field-shell-plain.tsx",
    why: "a FieldShell with no hint",
    text: `export const x = <FieldShell label="Token" value="" />;\n`,
  },
  {
    rule: "no-control-error-ink",
    file: "status-mark.css",
    why: "the status glyph in the error ink",
    text: ".status-mark--err { color: var(--err); }\n",
  },
  {
    rule: "no-control-error-ink",
    file: "tray-card.css",
    why: "the tray card's border in the error ink",
    text: ".notice-card--err { border-color: var(--err); }\n",
  },
  {
    rule: "no-control-error-ink",
    file: "invalid-field.css",
    why: "an invalid field's border",
    text: '.field input[aria-invalid="true"] { border-color: var(--err); }\n',
  },
  {
    rule: "no-control-error-ink",
    file: "plain-go.css",
    why: "the terminal square in ink",
    text: ".go { background: var(--ink); color: var(--canvas); }\n",
  },
  {
    rule: "one-way-out",
    file: "choice-secondary.tsx",
    why: "a secondary that is a real second road",
    text: `export const x = (
  <CeremonyShell
    name="Identity"
    primary={{ label: "Sign in", onClick: signIn }}
    secondary={{ label: "Use this device", choice: true, onClick: connect }}
  />
);\n`,
  },
  {
    rule: "one-way-out",
    file: "no-secondary.tsx",
    why: "the erase key alone",
    text: `export const x = (
  <CeremonyShell
    name="This browser"
    primary={{ label: "Erase this browser", tone: "danger", onClick: erase }}
  />
);\n`,
  },
];

let flagged: ReturnType<typeof lintSections>["flagged"];
beforeAll(() => {
  const files = new Map(
    [...SHOULD_FAIL, ...SHOULD_PASS].map(({ file, text }) => [file, text]),
  );
  const result = lintSections(files);
  expect(result.code).toBe(1);
  flagged = result.flagged;
});

describe("a red control, a second way out or a hint caption fails design lint", () => {
  it.each(SHOULD_FAIL.map((item) => [item.why, item] as const))(
    "rejects %s",
    (_, item) => {
      expect(flagged(item.file, item.rule)).toBe(true);
    },
  );

  it.each(SHOULD_PASS.map((item) => [item.why, item] as const))(
    "accepts %s",
    (_, item) => {
      expect(flagged(item.file, item.rule)).toBe(false);
    },
  );
});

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
