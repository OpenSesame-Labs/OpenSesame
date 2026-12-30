// scripts/security/removed-dependencies.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// scripts/lib/json-boundary.mjs
function hasPrimitiveTag(value, tag) {
  return (
    Object(value) !== value && Object.prototype.toString.call(value) === tag
  );
}
function isString(value) {
  return hasPrimitiveTag(value, "[object String]");
}
function isJsonObject(value) {
  return (
    value !== null &&
    Object(value) === value &&
    !Array.isArray(value) &&
    !Object.prototype.toString.call(value).endsWith("Function]")
  );
}

// scripts/security/removed-dependencies.test.mjs
var removed = /* @__PURE__ */ new Set(["braces", "node-forge", "jks-js"]);
var lock = JSON.parse(
  readFileSync(new URL("../../package-lock.json", import.meta.url), "utf8"),
);
function packageName(key) {
  const parts = key.split("node_modules/");
  return parts.length > 1 ? parts.at(-1) : void 0;
}
function assertAllowedReference(reference) {
  if (!isString(reference)) return;
  for (const name of removed) {
    assert.ok(
      !reference.startsWith(`${name}@`) && reference !== name,
      `Removed dependency alias: ${reference}`,
    );
  }
}
test("removed vulnerable devtools dependencies have no lockfile edges", () => {
  assert.ok(lock.lockfileVersion >= 3);
  const packages = lock.packages ?? {};
  assert.ok(isJsonObject(packages), "lockfile packages is an object");
  for (const [key, entry] of Object.entries(packages)) {
    const name = packageName(key);
    if (name !== void 0) {
      assert.ok(!removed.has(name), `Removed dependency package: ${key}`);
    }
    if (isString(entry?.name)) {
      assert.ok(
        !removed.has(entry.name),
        `Removed dependency name: ${entry.name}`,
      );
    }
    for (const field of [
      "dependencies",
      "devDependencies",
      "optionalDependencies",
    ]) {
      for (const dep of Object.keys(entry?.[field] ?? {})) {
        assert.ok(!removed.has(dep), `Removed dependency edge: ${dep}`);
        assertAllowedReference(dep);
      }
    }
  }
});

// scripts/security/glob-abort-compatibility.test.mjs
import assert2 from "node:assert/strict";
import { readdir } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test as test2 } from "node:test";
import { pathToFileURL } from "node:url";

var root = resolve(import.meta.dirname, "../..");
var consumers = ["workbox-build", "promptfoo"];
async function fill(root3, depth) {
  if (depth === 0) return;
  for (let index = 0; index < 4; index++) {
    const child = join(root3, `d${index}`);
    await mkdir(child);
    await fill(child, depth - 1);
  }
}
async function abortWalk(glob, directory, stream) {
  const controller = new AbortController();
  let reads = 0;
  let afterAbort = 0;
  const fs = {
    readdir(path, options2, callback) {
      reads++;
      if (controller.signal.aborted) afterAbort++;
      readdir(path, options2, (error, entries) => {
        if (reads === 1) controller.abort(new Error("probe abort"));
        callback(error, entries);
      });
    },
  };
  const options = { cwd: directory, signal: controller.signal, fs };
  if (stream) {
    await new Promise((done, reject) => {
      const walk = glob.globStream("**/*", options);
      walk.on("error", (error) =>
        error.message === "probe abort" ? done() : reject(error),
      );
      walk.on("end", () => reject(new Error("walk did not reject")));
      walk.resume();
    });
  } else {
    await assert2.rejects(glob.glob("**/*", options), /probe abort/);
  }
  await new Promise((done) => setTimeout(done, 100));
  assert2.equal(reads, 1);
  assert2.equal(afterAbort, 0);
}
test2(
  "glob 14 consumers stop both promise and stream traversal after abort",
  {
    timeout: 3e4,
  },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "glob-abort-"));
    try {
      await fill(directory, 3);
      for (const consumer of consumers) {
        const require3 = createRequire(
          join(root, "node_modules", consumer, "package.json"),
        );
        const entry = require3.resolve("glob");
        const packageRoot = dirname(dirname(dirname(entry)));
        const esm = await import(
          pathToFileURL(join(packageRoot, "dist/esm/index.js")).href
        );
        for (const glob of [require3("glob"), esm]) {
          await abortWalk(glob, directory, false);
          await abortWalk(glob, directory, true);
        }
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

// scripts/security/glob-backport-consumers.test.mjs
import assert3 from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync as readFileSync2,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire as createRequire2 } from "node:module";
import { tmpdir as tmpdir2 } from "node:os";
import {
  dirname as dirname2,
  join as join2,
  relative,
  resolve as resolve2,
} from "node:path";
import { test as test3 } from "node:test";
import { pathToFileURL as pathToFileURL2 } from "node:url";

var require2 = createRequire2(import.meta.url);
var root2 = resolve2(import.meta.dirname, "../..");
var local = (path) =>
  createRequire2(join2(root2, "node_modules", path, "package.json"));
function fixture() {
  const directory = mkdtempSync(join2(tmpdir2(), "glob-backport-"));
  mkdirSync(join2(directory, "src", "nested"), { recursive: true });
  for (const name of [
    "src/a.js",
    "src/a.test.js",
    "src/nested/b.js",
    "src/styles.css",
    "src/readme.md",
    "10000.txt",
  ]) {
    writeFileSync(join2(directory, name), name);
  }
  return directory;
}
test3(
  "Workbox retains large brace-pattern matches",
  {
    timeout: 3e4,
  },
  () => {
    const directory = fixture();
    try {
      const workboxGlob = local("workbox-build").resolve("glob");
      const { globSync } = require2(workboxGlob);
      assert3.deepEqual(globSync("{0..10000}.txt", { cwd: directory }), [
        "10000.txt",
      ]);
      const workboxMatcher = createRequire2(workboxGlob).resolve("minimatch");
      const { braceExpand: workboxBraceExpand } = require2(workboxMatcher);
      assert3.equal(workboxBraceExpand("{1..100001}.txt").length, 100000);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
test3("promptfoo expands its actual file references", async () => {
  const directory = fixture();
  try {
    const src = join2(root2, "node_modules/promptfoo/dist/src");
    const name = readdirSync(src).find(
      (file) =>
        /^file-.*\.js$/.test(file) &&
        readFileSync2(join2(src, file), "utf8").includes(
          "maybeLoadFromExternalFile",
        ),
    );
    assert3.ok(name, "promptfoo file loader missing");
    const module = await import(pathToFileURL2(join2(src, name)).href);
    const files = module.a(`file://${directory}/src/*.js`).sort();
    assert3.deepEqual(files, ["src/a.js", "src/a.test.js"]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
test3(
  "filesystem search and Stryker retain their minimatch behavior",
  async () => {
    const directory = fixture();
    try {
      const server = await import(
        pathToFileURL2(
          join2(
            root2,
            "node_modules/@modelcontextprotocol/server-filesystem/dist/lib.js",
          ),
        ).href
      );
      // server-filesystem 2.3.0 takes the allowlist per call. The 2026.8.31
      // global setter is gone; the third argument is the allowlist.
      const matches = await server.searchFilesWithValidation(
        directory,
        "**/*.js",
        [directory],
        {
          excludePatterns: ["**/*.test.js"],
        },
      );
      assert3.deepEqual(
        matches.map((path) => relative(directory, path)).sort(),
        ["src/a.js", "src/nested/b.js"],
      );
      const { FileMatcher } = await import(
        pathToFileURL2(
          join2(
            root2,
            "node_modules/@stryker-mutator/core/dist/src/config/file-matcher.js",
          ),
        ).href
      );
      const matcher = new FileMatcher(
        join2(directory, "src", "**", "*.{js,css}"),
      );
      assert3.equal(matcher.matches(join2(directory, "src", "a.js")), true);
      assert3.equal(
        matcher.matches(join2(directory, "src", "readme.md")),
        false,
      );
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
test3(
  "Storybook docgen uses the TypeScript 6 compiler API while root keeps 7",
  {
    timeout: 3e4,
  },
  async () => {
    // Storybook 11 reads props on the server with its `typescript` peer, and
    // turns docgen off when that peer is TypeScript 7.0, which has no API. The
    // root compiler is a separate, exact pin that moves on its own.
    const presetPath = createRequire2(
      join2(root2, "apps/pages/package.json"),
    ).resolve("@storybook/react/preset");
    const compiler = createRequire2(presetPath)("typescript");
    assert3.ok(compiler.JsxEmit);
    assert3.match(compiler.version, /^6\./);
    const rootCompiler = require2("typescript").version;
    assert3.equal(rootCompiler, lock.packages[""].devDependencies.typescript);
    assert3.match(rootCompiler, /^7\./);
    // The builder docgen packages and their patches went with Storybook 10.
    for (const name of [
      "@joshwooding/vite-plugin-react-docgen-typescript",
      "react-docgen",
      "react-docgen-typescript",
    ]) {
      const copies = Object.entries(lock.packages).filter(
        ([key, entry]) => packageName(key) === name || entry.name === name,
      );
      assert3.deepEqual(copies, [], name);
    }
    const directory = fixture();
    try {
      const file = join2(directory, "src", "Widget.tsx");
      writeFileSync(
        file,
        "export interface Props { label: string }\nexport function Widget(props: Props) { return null }\n",
      );
      const applied = new Map([
        ["features", { docgenServer: true }],
        ["typescript", {}],
        ["stories", []],
      ]);
      const options = {
        configDir: directory,
        presets: {
          apply: async (name, fallback) => applied.get(name) ?? fallback,
        },
      };
      const preset = await import(pathToFileURL2(presetPath).href);
      assert3.equal(
        await preset.isDocgenProviderEnabled(undefined, options),
        true,
      );
      const argTypes = await preset.internal_getArgTypesData(undefined, {
        ...options,
        componentFilePath: file,
        componentExportName: "Widget",
      });
      assert3.deepEqual(Object.keys(argTypes), ["label"]);
      assert3.equal(argTypes.label.type.name, "string");
      assert3.equal(argTypes.label.type.required, true);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
test3(
  "Workbox uses published glob 14 with the bounded minimatch 11",
  {
    timeout: 3e4,
  },
  async () => {
    for (const owner of ["workbox-build"]) {
      const glob = local(owner).resolve("glob");
      const globRoot = dirname2(dirname2(dirname2(glob)));
      assert3.equal(
        JSON.parse(readFileSync2(join2(globRoot, "package.json"), "utf8"))
          .version,
        "14.0.7",
      );
      const matcher = createRequire2(glob).resolve("minimatch");
      const matcherRoot = dirname2(dirname2(dirname2(matcher)));
      assert3.equal(
        JSON.parse(readFileSync2(join2(matcherRoot, "package.json"), "utf8"))
          .version,
        "11.0.25",
      );
      const esm = pathToFileURL2(join2(matcherRoot, "dist/esm/index.js")).href;
      for (const { Minimatch, minimatch } of [
        require2(matcher),
        await import(esm),
      ]) {
        const amplified = (count) => Array(count).fill("**/../a/b").join("/");
        assert3.throws(
          () =>
            new Minimatch(amplified(14), {
              optimizationLevel: 2,
              braceExpandMax: 128,
            }),
          /too many patterns/,
        );
        for (const braceExpandMax of [Number.NaN, Number.POSITIVE_INFINITY])
          assert3.throws(
            () =>
              new Minimatch(amplified(24), {
                optimizationLevel: 2,
                braceExpandMax,
              }),
            /too many patterns/,
          );
        assert3.equal(new Minimatch("**/*.js").match("src/a.js"), true);
        assert3.equal(new Minimatch("**/*.js").match("src/a.css"), false);
        for (const braceExpandMax of [Number.NaN, "invalid"])
          assert3.equal(
            minimatch.defaults({ braceExpandMax }).braceExpand("{1..100001}")
              .length,
            1e5,
          );
      }
    }
  },
);
