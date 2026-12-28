import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "@typescript/typescript6";
import { JSDOM } from "jsdom";
import { checkPlainLanguage, slogan } from "./design-lint-copy.mjs";

export { slogan };

const startup = "apps/pages/index.html";
const manifests = [
  "apps/pages/pwa-manifest.ts",
  "apps/pages/scripts/build-iwa-manifest.mjs",
];
const home = "apps/pages/public/";
const placements = new Map([
  ["README.md", `**${slogan}**`],
  ["DESIGN.md", `## Brand voice\n\n**${slogan}**`],
  ["AGENTS.md", `## 1. What this is\n\n${slogan}`],
  ["PRODUCT.md", `## Product Purpose\n\n${slogan}`],
  [`${home}about.html`, `<h1>About OpenSesame</h1>\n<p>${slogan}</p>`],
  [`${home}index.md`, `# OpenSesame\n\n${slogan}`],
  [`${home}llms.txt`, `# OpenSesame\n\n${slogan}`],
]);

function checkManifest(file, source) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
  const name = file.endsWith(".ts") ? "pwaManifest" : "manifest";
  for (const statement of tree.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      const value = declaration.initializer;
      if (
        declaration.name.getText(tree) !== name ||
        !value ||
        !ts.isObjectLiteralExpression(value)
      )
        continue;
      const description = value.properties.find(
        (property) => property.name?.getText(tree) === "description",
      );
      if (
        description &&
        ts.isPropertyAssignment(description) &&
        ts.isStringLiteral(description.initializer) &&
        description.initializer.text === slogan
      )
        return [];
    }
  }
  return ["Restore the exact slogan in the install description."];
}

export function brandIssues(file, source) {
  const issues = [];
  if (manifests.includes(file)) return checkManifest(file, source);
  const expected = placements.get(file);
  const text = source
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/^[ \t]+/gm, "")
    .replaceAll("\r", "");
  if (
    expected &&
    (!`\n${text}\n`.includes(`\n${expected}\n`) ||
      text.split(slogan).length !== 2)
  )
    issues.push(`Restore the exact introduction once: ${expected}`);
  const report = (_, line, rule, message) =>
    issues.push(`${line} ${rule}: ${message}`);
  if (/\.tsx?$/.test(file)) checkPlainLanguage(file, source, report, lineOf);
  if (file.endsWith(".html")) checkHtml(file, source, expected, issues, report);
  return issues;
}

const lineOf = (code, offset) => code.slice(0, offset).split("\n").length;

const descriptions = [
  'meta[name="description"]',
  'meta[property="og:description"]',
];

/** Check the page's introduction and return the element that holds it. */
function checkIntroduction(doc, file, expected, issues) {
  const isStartup = file === startup;
  const intro = isStartup
    ? doc.querySelector("main.boot .boot__lede")
    : expected && doc.querySelector("main > h1 + p");
  for (const selector of isStartup ? descriptions : []) {
    if (doc.querySelector(selector)?.content !== slogan)
      issues.push(`Restore the exact slogan in ${selector}.`);
  }
  if (
    (expected || isStartup) &&
    (intro?.textContent !== slogan ||
      intro.closest("[hidden],[aria-hidden=true]"))
  )
    issues.push("Show the exact slogan in the introduction.");
  return intro;
}

function checkHtml(file, source, expected, issues, report) {
  const dom = new JSDOM(source, { includeNodeLocations: true });
  try {
    const doc = dom.window.document;
    const intro = checkIntroduction(doc, file, expected, issues);
    const holdsSlogan = (node) =>
      node === intro ||
      (file === startup && node.matches(descriptions.join(",")));
    for (const node of doc.querySelectorAll(
      'p, title, label, button, h1, h2, meta[name="description"], meta[property="og:description"], [aria-label]',
    )) {
      const line = dom.nodeLocation(node)?.startLine ?? 1;
      const copy = node.getAttribute("content") ?? node.textContent;
      for (const words of [copy, node.getAttribute("aria-label")]) {
        if (!words || (words === slogan && holdsSlogan(node))) continue;
        checkPlainLanguage(
          "static.tsx",
          `<p>{${JSON.stringify(words)}}</p>`,
          (_, __, rule, message) => report(file, line, rule, message),
          lineOf,
        );
      }
    }
  } finally {
    dom.window.close();
  }
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
function main(mode) {
  const staged = mode === "--staged";
  const paths = new Set([
    ...placements.keys(),
    startup,
    ...manifests,
    `${home}privacy.html`,
    `${home}contact.html`,
  ]);
  const files = staged
    ? git("diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z")
    : git("ls-files", "-z");
  for (const file of files.split("\0")) {
    if (
      !/^(apps\/pages|packages\/app-core|apps\/browser-extension-autofill)\/(src|lib)\//.test(
        file,
      ) ||
      /\.(test|spec|fixture)\.|__tests__/.test(file)
    )
      continue;
    if (
      /\.tsx$|(?:messages|labels|copy|error-text|failure-text|submit-errors)\.ts$/.test(
        file,
      )
    )
      paths.add(file);
  }
  for (const file of paths) {
    // Sparse CI checkouts omit root documents. Hooks must see partially staged edits.
    const source =
      staged || (mode === "--ci" && placements.has(file))
        ? git("show", `:${file}`)
        : readFileSync(file, "utf8");
    for (const issue of brandIssues(file, source)) {
      console.error(`${file}: ${issue}`);
      process.exitCode = 1;
    }
  }
  if (!process.exitCode)
    console.log(`Brand voice checked in ${paths.size} files.`);
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main(process.argv[2]);
