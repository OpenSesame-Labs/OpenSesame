import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import {
  allowsServiceWorkers,
  firstLoadCalls,
  isWalkScript,
  walksThatRaceTheFirstLoad as races,
  withoutComments,
} from "./sw-first-load-guard.mjs";

const directory = "apps/pages/scripts";
const walk = (path, text) => ({ path: `${directory}/${path}`, text });
const context =
  'const context = await browser.newContext({ serviceWorkers: "allow" });';
const navigate =
  "const page = await context.newPage();\nawait page.goto(scope);";
const racing = `${context}\n${navigate}\nawait doorGuest(page).click();`;
const guarded = `
import { trackControlledBirth, untilBornControlled } from "./lib/push-worker-harness.mjs";
${context}
await trackControlledBirth(context);
${navigate}
await untilBornControlled(page);
`;

describe("which scripts are walks", () => {
  it("covers scripts under the Pages scripts directory, not their tests", () => {
    for (const [path, expected] of [
      ["apps/pages/scripts/verify-push.mjs", true],
      ["apps/pages/scripts/lib/capture-harness.mjs", true],
      ["apps/pages/scripts/lib/push-stack.test.mjs", false],
      ["apps/pages/src/lib/a.mjs", false],
      ["scripts/lib/a.mjs", false],
    ])
      expect(isWalkScript(path), path).toBe(expected);
  });
});

describe("a context that lets service workers run", () => {
  it("is recognised by its option, in any quoting", () => {
    expect(allowsServiceWorkers('{ serviceWorkers: "allow" }')).toBe(true);
    expect(allowsServiceWorkers("{ serviceWorkers:'allow' }")).toBe(true);
    expect(allowsServiceWorkers('{ serviceWorkers: "block" }')).toBe(false);
    expect(allowsServiceWorkers("browser.newContext()")).toBe(false);
  });

  it("is not recognised in a comment", () => {
    expect(allowsServiceWorkers('// serviceWorkers: "allow"\nx()')).toBe(false);
    expect(allowsServiceWorkers('/* serviceWorkers: "allow" */')).toBe(false);
  });

  it("keeps a URL's slashes when comments are stripped", () => {
    const code = withoutComments('go("http://a.test/") // note\nnext();');
    expect(code).toContain("http://a.test/");
    expect(code).not.toContain("note");
  });
});

describe("the two halves of the cure", () => {
  it("are read as calls, not as an import or a word in a comment", () => {
    const imported =
      "import { trackControlledBirth, untilBornControlled } from './h.mjs';";
    const commented = "// untilBornControlled(page)\ntrackControlledBirth(c)";
    for (const [code, tracks, waits] of [
      [guarded, true, true],
      [racing, false, false],
      [imported, false, false],
      [commented, true, false],
    ])
      expect(firstLoadCalls(code), code).toEqual({ tracks, waits });
  });
});

describe("walksThatRaceTheFirstLoad", () => {
  const check = (text) => races([walk("verify-x.mjs", text)]);
  it("flags a walk that allows workers and does neither", () => {
    expect(check(racing)).toEqual([
      {
        path: "apps/pages/scripts/verify-x.mjs",
        missing: ["trackControlledBirth(context)", "untilBornControlled(page)"],
      },
    ]);
  });

  it("names the half that is missing", () => {
    const text = guarded.replace("await untilBornControlled(page);", "");
    expect(check(text).map((f) => f.missing)).toEqual([
      ["untilBornControlled(page)"],
    ]);
  });

  it("passes a guarded walk, a blocked one and a script outside the scope", () => {
    const files = [
      walk("verify-a.mjs", guarded),
      walk("verify-b.mjs", racing.replace("allow", "block")),
      { path: "scripts/lib/other.mjs", text: racing },
      walk("lib/a.test.mjs", racing),
    ];
    expect(races(files)).toEqual([]);
  });
});

describe("the workspace", () => {
  it("has no browser walk that lets workers run without outwaiting the first load", () => {
    const dir = join(import.meta.dirname, "../..", directory);
    const files = readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => !entry.isDirectory() && entry.name.endsWith(".mjs"))
      .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
      .map((path) =>
        walk(path.replaceAll("\\", "/"), readFileSync(join(dir, path), "utf8")),
      );
    const allowing = files.filter(
      (file) => isWalkScript(file.path) && allowsServiceWorkers(file.text),
    );
    // The sweep is only a guard while it can see the walks it guards.
    expect(allowing.length).toBeGreaterThanOrEqual(4);
    expect(races(files)).toEqual([]);
  });
});
