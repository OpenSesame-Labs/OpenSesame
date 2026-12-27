// Read manifests and source from the same staged index or PR head, never
// from unstaged changes that could mask an invalid import.
import { execFileSync } from "node:child_process";
import { matchesGlob } from "node:path";
import { checkImports } from "../lib/workspace-api.mjs";

function git(...args) {
  return execFileSync("git", args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
}
const [mode, base, head] = process.argv.slice(2);
const staged = mode === "--staged";
if (
  !staged &&
  mode !== "--audit" &&
  !(mode === "--pr" && [base, head].every((sha) => /^[a-f0-9]{40}$/u.test(sha)))
)
  throw new Error("Expected --staged, --audit or --pr BASE_SHA HEAD_SHA");

const ref = staged ? "" : (head ?? "HEAD");
const read = (path) => git("show", `${ref}:${path}`);
const paths = (
  staged
    ? git("ls-files", "-z")
    : git("ls-tree", "-r", "--name-only", "-z", ref)
).split("\0");
const globs = JSON.parse(read("package.json")).workspaces;
const workspaces = paths
  .filter((path) => path.endsWith("/package.json"))
  .map((path) => path.slice(0, -"/package.json".length))
  .filter((dir) => globs.some((glob) => matchesGlob(dir, glob)))
  .map((dir) => {
    const { name, exports } = JSON.parse(read(`${dir}/package.json`));
    return { name, dir, exports };
  });
const files =
  mode === "--audit"
    ? paths
    : git(
        "diff",
        "--no-renames",
        "--diff-filter=AMT",
        "--name-only",
        "-z",
        staged ? "--cached" : `${base}...${head}`,
        "--",
      ).split("\0");
for (const file of files) {
  if (!/\.[cm]?[jt]sx?$/u.test(file)) continue;
  const source = read(file);
  for (const finding of checkImports(file, source, workspaces)) {
    console.error(finding);
    process.exitCode = 1;
  }
}
