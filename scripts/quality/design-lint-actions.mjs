/** Structural checks for action keys and read-only detail groups. */
import ts from "@typescript/typescript6";

// Match only unambiguous actions. A component can show feedback (e.g. a
// check after copying), so look for the action glyph among all its states.
const symbols = [
  [/^Edit\b/, ["Edit"]],
  [/^Copy\b/, ["Copy"]],
  [/^(Delete|Empty trash)\b/, ["Trash"]],
  [/^(Retry|Try again|Refresh|Reload|Start over)\b/, ["Refresh"]],
  [/^Sign out\b/, ["SignOut"]],
  [/^Switch account$/, ["Swap"]],
  [/^Clear$/, ["X"]],
  [/^Generate another password$/, ["Refresh"]],
  [/^(Cancel|Close)$/, ["X"]],
  [/^Start tutorial$/, ["Play"]],
  [/^Turn off tips$/, ["SkipAll"]],
  [/^Look up$/, ["Search"]],
];

function attribute(node, name) {
  const value = node.attributes.properties.find(
    (p) => ts.isJsxAttribute(p) && p.name.text === name,
  )?.initializer;
  if (value && ts.isStringLiteral(value)) return value.text;
  if (!value || !ts.isJsxExpression(value)) return "";
  const expression = value.expression;
  if (expression && ts.isStringLiteralLike(expression)) return expression.text;
  return expression && ts.isTemplateExpression(expression)
    ? expression.head.text
    : "";
}

function emptyDetail(element, tree) {
  const body = element.children.filter((child) => {
    if (ts.isJsxText(child)) return Boolean(child.text.trim());
    if (ts.isJsxExpression(child)) return Boolean(child.expression);
    return (
      !ts.isJsxElement(child) ||
      !/^h[1-6]$/.test(child.openingElement.tagName.getText(tree))
    );
  });
  return body.every((child) => {
    const text = child.getText(tree);
    if (
      /\b(?:Edit to |only (?:available |visible )?in edit mode|Select Edit to )/i.test(
        text,
      )
    )
      return true;
    if (ts.isJsxExpression(child)) {
      const expression = child.expression;
      if (!expression || expression.kind === ts.SyntaxKind.NullKeyword)
        return true;
      return /^(?:isEditing|editing|editMode)\s*(?:&&|\?.*:\s*null$)/s.test(
        expression.getText(tree),
      );
    }
    if (!ts.isJsxElement(child)) return false;
    const opening = child.openingElement;
    return (
      /^(?:a|Link|UpLink|button|IconKey)$/.test(
        opening.tagName.getText(tree),
      ) &&
      (/\/edit\b/.test(opening.getText(tree)) ||
        /^(?:Edit|Edit item)$/.test(
          attribute(opening, "aria-label") || attribute(opening, "label"),
        ))
    );
  });
}

export function checkActions(file, source, report, lineOf) {
  if (
    !/<(button|a|Link|NavLink|UpLink|IconKey|ActionKey|section)\b/.test(source)
  )
    return;
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
  function check(element) {
    const opening = element.openingElement;
    const tag = opening.tagName.getText(tree);
    const classes = attribute(opening, "className").split(/\s+/);
    const fail = (rule, message) =>
      report(file, lineOf(source, element.getStart(tree)), rule, message);
    if (tag === "section" && classes.includes("detail__group")) {
      if (emptyDetail(element, tree)) {
        fail(
          "empty-detail-group",
          "Omit a detail subsection when its only action is to open the editor. Keep the card's Edit key.",
        );
      }
      return;
    }
    if (
      !["IconKey", "ActionKey"].includes(tag) &&
      !classes.includes("icon-btn")
    )
      return;
    if (["a", "Link", "UpLink", "NavLink", "button"].includes(tag)) {
      const names = new Set(
        opening.attributes.properties
          .filter(ts.isJsxAttribute)
          .map((prop) => prop.name.text),
      );
      if (!names.has("aria-label") || !names.has("title")) {
        fail(
          "named-action",
          "Give the icon key an accessible name and tooltip, or use IconKey.",
        );
      }
    }
    const label = attribute(
      opening,
      tag === "IconKey" ? "label" : "aria-label",
    );
    const body = source.slice(
      opening.end,
      element.closingElement.getStart(tree),
    );
    const glyphs = [...body.matchAll(/<Icon(\w+)\b/g)].map((match) => match[1]);
    const expected = symbols.find(([pattern]) => pattern.test(label))?.[1];
    if (
      expected &&
      glyphs.length &&
      !expected.some((icon) => glyphs.includes(icon))
    ) {
      fail(
        "action-symbol",
        `Use ${expected.map((i) => "Icon" + i).join(" or ")} for “${label.trim()}”.`,
      );
    }
    if (
      element.children.some(
        (child) =>
          (ts.isJsxText(child) && child.text.trim()) ||
          (ts.isJsxExpression(child) &&
            child.expression &&
            /^(?:[\w$]+\.)*(?:label|verb|title)$/.test(
              child.expression.getText(tree),
            )),
      )
    ) {
      fail(
        "icon-key-text",
        "Keep the action label in the accessible name and tooltip. Render only its icon on the key.",
      );
    }
  }
  function visit(node) {
    if (ts.isJsxElement(node)) check(node);
    ts.forEachChild(node, visit);
  }
  visit(tree);
}
