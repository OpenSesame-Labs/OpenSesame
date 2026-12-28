#!/usr/bin/env node
import { cpSync, existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isTestOnly, MANIFEST_NAME } from "../assets/anti-slop/verify.mjs";

const skillRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// The plugin this repository lints with, and what only a copy carries.
const source = resolve(skillRoot, "../../tools/oxlint/anti-slop");
const asset = join(skillRoot, "assets/anti-slop");
const NOT_SHIPPED = new Set([".turbo", "node_modules", "package.json", "vitest.config.ts"]);
const arguments_ = process.argv.slice(2);
const OPTIONS = ["--force", "--no-tests"];

// Anything that is not an accepted option or the one destination is refused
// before a file is written: a typo such as `--no-test` must never install the tests.
function parseArguments(argumentsList) {
  let destination;
  for (const argument of argumentsList) {
    if (argument.startsWith("-") && !OPTIONS.includes(argument)) {
      return { refusal: `Unknown option "${argument}"; the accepted options are --force and --no-tests.` };
    }
    if (argument.startsWith("-")) continue;
    if (argument === "") return { refusal: "The destination is an empty string; pass a path or leave it out." };
    if (destination !== undefined) {
      return { refusal: `Unexpected extra argument "${argument}"; install.mjs takes at most one destination.` };
    }
    destination = argument;
  }
  return { destination };
}

const { destination: targetArgument, refusal } = parseArguments(arguments_);
if (refusal !== undefined) {
  console.error(refusal);
  process.exit(2);
}
const target = resolve(process.cwd(), targetArgument ?? "tools/oxlint/anti-slop");
const force = arguments_.includes("--force");
const noTests = arguments_.includes("--no-tests");

if (existsSync(target) && !force) {
  console.error(`Refusing to overwrite ${target}. Re-run with --force only after reviewing the existing files.`);
  process.exit(1);
}

if (!existsSync(join(source, "index.ts"))) {
  console.error(`The plugin source is missing: ${source}. Run install.mjs from an OpenSesame checkout.`);
  process.exit(1);
}

// `isTestOnly` is verify.mjs's own predicate, so what is left out here is what
// `verify.mjs --no-tests` does not expect.
const keep = (path) => {
  const name = relative(source, path).split(sep).join("/");
  return !NOT_SHIPPED.has(name.split("/")[0]) && !(noTests && isTestOnly(name));
};

cpSync(source, target, { recursive: true, force, filter: keep });
for (const name of [MANIFEST_NAME, "verify.mjs"])
  if (existsSync(join(asset, name))) cpSync(join(asset, name), join(target, name));
console.log(`Copied the anti-slop plugin to ${target}`);
console.log(`Configure Oxlint with: ${target}/index.ts`);
if (noTests) {
  const shipped = readFileSync(join(asset, MANIFEST_NAME), "utf8").split("\n");
  const left = shipped.filter((line) => isTestOnly(line.split("  ")[1] ?? "")).length;
  console.log(`Left out ${left} test files (--no-tests). Verify the copy with: node ${target}/verify.mjs --no-tests`);
}
