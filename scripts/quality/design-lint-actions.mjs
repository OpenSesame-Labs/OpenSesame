/** Structural checks for action keys and read-only detail groups. */
import ts from "@typescript/typescript6";

// Match only unambiguous actions. A component can show feedback (e.g. a
// check after copying), so look for the action glyph among all its states.
const symbols = [
  [/^Print\b/, ["Print"]],
  [/^Download\b/, ["Download"]],
  [/^Share$/, ["Share"]],
  [/^Lock vault$/, ["Lock"]],
  [/^Back(?: to\b|$)/, ["ChevronLeft"]],
  [/^New (?:vault|account|item|user|member|application|agent)$/, ["Plus"]],
  [/^Edit\b/, ["Edit"]],
  [/^Copy\b/, ["Copy"]],
  [/^(Delete|Empty trash)\b/, ["Trash"]],
  [/^(Retry|Try again|Refresh|Reload|Start over)\b/, ["Refresh"]],
  [/^Sign out\b/, ["SignOut"]],
  [/^Switch account$/, ["Swap"]],
  [/^Clear$/, ["X"]],
  [/^Generate another password$/, ["Refresh"]],
  [/^(Cancel|Close)$/, ["X"]],
  [/^(Start tutorial|Open vault doors)$/, ["Play"]],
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

function isHeading(node, tree) {
  return (
    /^h[1-6]$/.test(node.tagName.getText(tree)) ||
    attribute(node, "className").split(/\s+/).includes("detail__grouphead")
  );
}

function isHidden(opening, tree) {
  return opening.attributes.properties.some(
    (prop) =>
      ts.isJsxAttribute(prop) &&
      prop.name.text === "hidden" &&
      (!prop.initializer ||
        prop.initializer.getText(tree) === "{true}" ||
        ts.isStringLiteral(prop.initializer)),
  );
}

function emptyDetail(element, tree) {
  const body = element.children.filter((child) => {
    if (ts.isJsxText(child)) return Boolean(child.text.trim());
    if (ts.isJsxExpression(child)) return Boolean(child.expression);
    return !ts.isJsxElement(child) || !isHeading(child.openingElement, tree);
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
      return /^(?:\w+\.)?(?:isEditing|editing|editMode|isEditMode)\s*(?:&&|\?.*:\s*null$)/s.test(
        expression.getText(tree),
      );
    }
    if (ts.isJsxFragment(child)) return emptyDetail(child, tree);
    if (!ts.isJsxElement(child) && !ts.isJsxSelfClosingElement(child))
      return false;
    const opening = child.openingElement ?? child;
    if (isHidden(opening, tree)) return true;
    if (
      ts.isJsxElement(child) &&
      /^(div|span|p)$/.test(opening.tagName.getText(tree))
    )
      return emptyDetail(child, tree);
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

function visibleLabel(element, tree) {
  return element.children.some((child) => {
    if (ts.isJsxText(child)) return Boolean(child.text.trim());
    if (ts.isJsxFragment(child)) return visibleLabel(child, tree);
    if (ts.isJsxElement(child)) {
      const opening = child.openingElement;
      if (
        opening.tagName.getText(tree) === "svg" ||
        attribute(opening, "className").includes("visually-hidden")
      )
        return false;
      return visibleLabel(child, tree);
    }
    if (!ts.isJsxExpression(child) || !child.expression) return false;
    return ts.isStringLiteralLike(child.expression)
      ? Boolean(child.expression.text.trim())
      : /^(?:[\w$]+\.)*(?:label|verb|title)$/.test(
          child.expression.getText(tree),
        );
  });
}

export function checkActions(file, source, report, lineOf) {
  if (
    !/<(button|a|Link|NavLink|UpLink|IconKey|ActionKey|section|div|fieldset)\b/.test(
      source,
    )
  )
    return;
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
  function check(element) {
    const opening = element.openingElement ?? element;
    const tag = opening.tagName.getText(tree);
    const classes = attribute(opening, "className").split(/\s+/);
    const fail = (rule, message) =>
      report(file, lineOf(source, element.getStart(tree)), rule, message);
    if (classes.includes("detail__group")) {
      if (!element.children || emptyDetail(element, tree)) {
        fail(
          "empty-detail-group",
          "Omit a detail subsection when its only action is to open the editor. Keep the card's Edit key.",
        );
      }
      return;
    }
    if (
      !["IconKey", "ActionKey"].includes(tag) &&
      !classes.includes("icon-btn") &&
      !classes.includes("go")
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
    if (element.children && visibleLabel(element, tree)) {
      fail(
        "icon-key-text",
        "Keep the action label in the accessible name and tooltip. Render only its icon on the key.",
      );
    }
    checkSymbol(element, opening, tag, fail);
  }
  function checkSymbol(element, opening, tag, fail) {
    if (
      !element.children?.some(
        (child) =>
          !ts.isJsxText(child) &&
          (!ts.isJsxExpression(child) || child.expression),
      )
    ) {
      fail("action-symbol", "An action key needs a visible symbol.");
      return;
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
  }
  function visit(node) {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) check(node);
    ts.forEachChild(node, visit);
  }
  visit(tree);
}

export const standalone = [
  "apps/pages/index.html",
  "ops/vercel/telemetry/index.html",
  "ops/vercel/telemetry/dashboard.jsx",
];
