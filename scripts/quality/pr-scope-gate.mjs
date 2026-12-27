// Check a single review diff. A push update range can miss earlier commits,
// and a merge queue or main build can contain several independent PRs.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

function git(...args) {
  return execFileSync("git", args, {
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
}

const otherRoots = [
  "tests/fuzz/cargo",
  "tests/fuzz/jazzer",
  "tests/mtls-interop",
  "tests/redteam",
  "tests/visual-contract",
  "tools/mock-upstream-idp",
  "tools/oxlint/anti-slop",
];

function owner(path) {
  return (
    /^(?:apps|packages|crates|examples)\/[^/]+(?=\/)/u.exec(path)?.[0] ??
    otherRoots.find((root) => path.startsWith(`${root}/`))
  );
}

// Count both sides of moves and keep tabs/newlines in filenames intact.
function changedFile(entry) {
  const [added, removed, ...name] = entry.split("\t");
  const path = name.join("\t");
  const lock = path === "Cargo.lock" || path === "package-lock.json";
  const lines = lock || added === "-" ? 0 : Number(added) + Number(removed);
  return { path, lines };
}

function checkBudget(label, files) {
  const lines = files.reduce((sum, file) => sum + file.lines, 0);
  const over = lines > 400 || files.length > 20;
  if (!over && lines < 300 && files.length < 16) return;
  const largest = files
    .sort((a, b) => b.lines - a.lines)
    .slice(0, 3)
    .map((file) => `${JSON.stringify(file.path)} (${file.lines})`)
    .join(", ");
  const message = `${label}: ${lines}/400 changed lines, ${files.length}/20 files. Largest: ${largest}. Split unrelated work or make each dependent step a separately reversible GitHub stack layer.`;
  if (over) throw new Error(message);
  console.warn(`Approaching PR size budget: ${message}`);
}

function check(label, ...range) {
  const files = git("diff", "--numstat", "--no-renames", "-z", ...range, "--")
    .split("\0")
    .filter(Boolean)
    .map(changedFile);
  const roots = new Set(files.map((file) => owner(file.path)).filter(Boolean));
  if (roots.size > 1) {
    throw new Error(
      `${label} touches ${[...roots].join(", ")}. Split into one package per PR. Use a GitHub PR stack for dependent changes (docs/contributing/shipping.md).`,
    );
  }
  checkBudget(label, files);
}

function checkBranch(ref, head) {
  const branch = ref.replace(/^refs\/heads\//u, "");
  const configured = git(
    "config",
    "--default",
    "origin/main",
    "--get",
    `branch.${branch}.prBase`,
  ).trim();
  const base = git(
    "rev-parse",
    "--verify",
    "--end-of-options",
    `${configured}^{commit}`,
  ).trim();
  check(`${branch} against ${configured}`, `${base}...${head}`);
}

function checkPush() {
  const input = process.stdin.isTTY ? "" : readFileSync(0, "utf8").trim();
  if (!input) {
    checkBranch(git("rev-parse", "--abbrev-ref", "HEAD").trim(), "HEAD");
    return;
  }
  for (const line of input.split("\n")) {
    const [ref, head, destination] = line.split(" ");
    if (!destination?.startsWith("refs/heads/") || /^0+$/u.test(head)) continue;
    checkBranch(ref.startsWith("refs/heads/") ? ref : destination, head);
  }
}

function requireRollback(body) {
  const text = (body ?? "")
    .replace(/<!--[\s\S]*?-->/gu, "")
    .replaceAll("\r", "");
  const section = text
    .split(/^## Rollback[ \t]*$/imu)[1]
    ?.split(/^#{1,6} /mu)[0];
  const action = /^Action:[ \t]*(.+)$/imu.exec(section ?? "")?.[1].trim();
  const verify = /^Verify:[ \t]*(.+)$/imu.exec(section ?? "")?.[1].trim();
  if (
    !action ||
    !verify ||
    action === verify ||
    [action, verify].some(
      (value) =>
        !/\p{L}/u.test(value) ||
        /^(?:todo|tbd|none|n\/?a|pending)\b/iu.test(value),
    )
  ) {
    throw new Error(
      "Fill in ## Rollback with Action: how to undo this PR independently and Verify: how to confirm recovery.",
    );
  }
}

function checkPR() {
  const pr = JSON.parse(
    readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"),
  ).pull_request;
  check(`PR #${pr.number}`, `${pr.base.sha}...${pr.head.sha}`);
  if (!pr.draft) requireRollback(pr.body);
  if (pr.base.ref === "main") return;
  // gh stack submit creates the PRs before registering the stack.
  if (!pr.stack) {
    const linked = execFileSync(
      "gh",
      [
        "api",
        `repos/${process.env.GITHUB_REPOSITORY}/pulls/${pr.number}`,
        "--jq",
        ".stack != null",
      ],
      { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" },
    );
    if (linked.trim() !== "true")
      throw new Error(
        "Register this branch with gh stack submit, then rerun CI. A branch chain alone does not create a GitHub stack.",
      );
  }
  if (!pr.draft)
    throw new Error("Keep upper PRs in draft until restacked onto main.");
}

try {
  switch (process.argv[2]) {
    case "--staged":
      check("Staged changes", "--cached");
      break;
    case "--push-refs":
      checkPush();
      break;
    case "--pr":
      checkPR();
      break;
    default:
      throw new Error("Expected --staged, --push-refs or --pr");
  }
} catch (error) {
  console.error("PR scope:", error.message);
  process.exitCode = 1;
}
