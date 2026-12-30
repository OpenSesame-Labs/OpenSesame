export const failingActions = [
  {
    rule: "action-symbol",
    file: "missing-glyph.tsx",
    why: "a named key without a symbol",
    text: '<button className="icon-btn" aria-label="Open vault doors" title="Open vault doors" />',
  },
  {
    rule: "icon-key-text",
    file: "nested-key.tsx",
    why: "a label nested in a commit link",
    text: '<a className="go" aria-label="Open" title="Open"><IconExternal/><span>{label}</span></a>',
  },
  {
    rule: "action-symbol",
    file: "printer.tsx",
    why: "a download symbol for printing",
    text: '<IconKey label="Print"><IconDownload/></IconKey>',
  },
  {
    rule: "empty-detail-group",
    file: "wrapped.tsx",
    why: "a wrapped editing field under a permanent heading",
    text: '<div className="detail__group"><span className="detail__grouphead">Setup</span><div>{props.isEditing && <Field/>}</div></div>',
  },
  {
    rule: "empty-detail-group",
    file: "hidden.tsx",
    why: "a hidden field with an editor shortcut",
    text: '<section className="detail__group"><h2>Setup</h2><div hidden>Field</div><div><Link to="/items/2/edit"><IconEdit/></Link></div></section>',
  },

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
];
export const passingActions = [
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
];
