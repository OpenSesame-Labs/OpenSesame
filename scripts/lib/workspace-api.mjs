// Parse literal module references, including type-only references and re-exports.
// Let the compiler check symbol names and actual files behind public subpaths.
import { posix } from "node:path";
import ts from "@typescript/typescript6";
import { isJsonObject, isString } from "./json-boundary.mjs";

function targetExists(target) {
  if (isString(target)) return target.startsWith("./");
  return (
    (Array.isArray(target) || isJsonObject(target)) &&
    Object.values(target).some(targetExists)
  );
}

function exposes(map, key) {
  if (!map || !Object.keys(map).some((k) => k.startsWith(".")))
    return key === "." && targetExists(map);
  if (Object.hasOwn(map, key)) return targetExists(map[key]);
  // The most specific wildcard wins, including an explicit null exclusion.
  const patterns = Object.keys(map)
    .filter((k) => k.includes("*"))
    .sort((a, b) => b.indexOf("*") - a.indexOf("*") || b.length - a.length);
  for (const pattern of patterns) {
    const [prefix, suffix] = pattern.split("*");
    if (
      key.startsWith(prefix) &&
      key.endsWith(suffix) &&
      key.length > prefix.length + suffix.length
    )
      return targetExists(map[pattern]);
  }
  return false;
}

function moduleReference(node) {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
    return node.moduleSpecifier;
  if (ts.isExternalModuleReference(node)) return node.expression;
  if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument))
    return node.argument.literal;
  if (
    ts.isCallExpression(node) &&
    (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) &&
        node.expression.text === "require") ||
      (ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === "require" &&
        node.expression.name.text === "resolve"))
  )
    return node.arguments[0];
}

export function checkImports(file, source, workspaces) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const findings = [];
  const owner = (path) =>
    workspaces.find(
      (pkg) => path === pkg.dir || path.startsWith(`${pkg.dir}/`),
    );
  const current = owner(file);
  function inspect(ref) {
    const spec = ref.text.split(/[?#]/u)[0];
    const relative = spec.startsWith(".") || spec.startsWith("/");
    const path = posix.resolve("/", posix.dirname(file), spec).slice(1);
    const installed = path.split("node_modules/").at(-1);
    const name = relative ? installed : spec;
    const named = workspaces.find(
      (p) => name === p.name || name.startsWith(`${p.name}/`),
    );
    const pkg = relative && path === installed ? owner(path) : named;
    if (!pkg || pkg === current) return;
    const key = `.${spec.slice(pkg.name.length)}`;
    if (
      !relative &&
      !/(^|\/)\.{1,2}(\/|$)/u.test(key.slice(2)) &&
      (pkg.exports === undefined ? key === "." : exposes(pkg.exports, key))
    )
      return;
    const { line } = tree.getLineAndCharacterOfPosition(ref.getStart());
    findings.push(
      `${file}:${line + 1}: ${ref.text} crosses a package boundary. Use an exported entry of ${pkg.name} (${pkg.dir}/package.json).`,
    );
  }
  function visit(node) {
    const ref = moduleReference(node);
    if (ref && ts.isStringLiteralLike(ref)) inspect(ref);
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return findings;
}
