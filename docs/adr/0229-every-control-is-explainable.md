# ADR 0229 — Every control is explainable, one way

- **Status:** Accepted
- **Date:** 2026-12-19
- **Builds on:** [ADR 0088](0088-ai-native-contextual-support.md) (support
  points, never acts), [ADR 0156](0156-keybindings-and-macros.md) (keys are a
  person's own), [ADR 0163](0163-tutorial-mode.md) (every feature is taught)

## Context

The rail tree and the rest of the Pages UI follow DESIGN.md's rule against
explainer prose: no caption under a row, button or field. The sentence that
says what a control is went into `title`, which a mouse can reach by hovering
and nothing else can. A keyboard user, a phone and a screen reader each had a
different way to learn what a row was, or none. Rows in the tree had nothing
at all beyond their name ("grants", "policies", "config.yaml").

## Decision

1. **One interaction, every control.** Any control can be asked "what is
   this?" by `K` (the keymap command `help.explain`, rebindable like any
   other) on whatever holds the cursor, including a tree's current row, or by
   `Explain`, which `openContextMenu` adds as the last entry of every menu
   opened by `contextmenu` (right click, long press, `Shift+F10`, Menu key,
   `Shift+Enter` on a tree). A long press opens that menu on any control,
   not only tree rows and links, and a select, checkbox or switch gets this
   menu instead of the browser's; a field that takes text keeps the
   browser's menu (paste, spelling), and a control with its own hold
   (`data-own-hold`) keeps it. A key's own menu of choices (`⋯`, Add) is left
   alone. An open explanation is the first rung of the Escape ladder: Escape
   closes it and nothing else.
2. **The answer lives on the control.** `apps/pages/src/lib/explain/` reads
   `data-explain` first (a `TreeRow`'s `explain`, fed from a section
   contribution's or page-tree source's `explain`), then `aria-description`
   and `title` where they say more than the name, then a sentence from the
   control's role (a directory opens with Right arrow, a switch is on or off).
   No control is left without an answer, and no list of answers is kept apart
   from what it describes.
3. **Shown only when asked.** `ExplainCard` draws one non-modal card beside
   the control, or along the bottom edge under a coarse pointer. It takes no
   focus, is read once through a polite live region, and closes on Escape,
   the next key, a press elsewhere, a scroll, or focus moving on. Because it is
   the sentence that was asked for, it is content, not explainer prose
   (docs/design/controls.md § 0).
4. **It acts on nothing.** Explaining reads attributes the page already
   rendered. It opens nothing, navigates nowhere and sends nothing, so it adds
   no road to authority (ADR 0088).

## Consequences

- A new section, Settings panel, Access or Identity tab gets its sentence by
  setting `explain` beside its label; without one it still answers from its
  role.
- `K` is taught in the keyboard tour (`vault.keys.bar`) and listed in
  Keybindings.
- Hover tooltips remain; this adds the same knowledge for keyboard, touch and
  assistive technology.
