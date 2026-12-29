import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pagesBase, stageDist } from "./live-bundle-poll.harness.mjs";
import {
  cssUrlRefsFromStylesheet,
  dynamicImportRefsFromJs,
  listStagedShellAssetPaths,
  shellAssetRefs,
  shellAssetRelative,
} from "./live-bundle-poll.mjs";

test("shellAssetRefs ignores data-src and reads tags past > inside quotes", () => {
  const html = [
    '<div data-src="/OpenSesame/assets/ghost.js">',
    '<script type="module" src="/OpenSesame/assets/real.js" title="a>b">',
    '<link rel="stylesheet" data-href="/OpenSesame/assets/fake.css" href="/OpenSesame/assets/app.css">',
    "</script>",
  ].join("");
  assert.deepEqual(shellAssetRefs(html), [
    "/OpenSesame/assets/real.js",
    "/OpenSesame/assets/app.css",
  ]);
});

test("shellAssetRelative strips query from absolute same-origin URLs", () => {
  const base = "https://example.github.io/OpenSesame/";
  assert.equal(
    shellAssetRelative(
      "https://example.github.io/OpenSesame/assets/main.js?release=abc",
      base,
    ),
    "assets/main.js",
  );
});

test("dynamicImportRefsFromJs includes side-effect and minified export-from", () => {
  const source = 'import"./side.js";export{a}from"./peer.js";\n';
  assert.deepEqual(
    new Set(dynamicImportRefsFromJs(source)),
    new Set(["./side.js", "./peer.js"]),
  );
});

test("dynamicImportRefsFromJs finds newline-separated static imports", () => {
  const source = [
    'import { a } from "./one.js"',
    'import { b } from "./two.js"',
    'import "./three.css"',
    'export { c } from "./four.js"',
    "",
  ].join("\n");
  assert.deepEqual(
    new Set(dynamicImportRefsFromJs(source)),
    new Set(["./one.js", "./two.js", "./three.css", "./four.js"]),
  );
});

test("dynamicImportRefsFromJs allows whitespace after a separator", () => {
  const source = 'import"./a.js"; \n import"./b.js";\n\timport"./c.css"\n';
  assert.deepEqual(
    new Set(dynamicImportRefsFromJs(source)),
    new Set(["./a.js", "./b.js", "./c.css"]),
  );
});

test("dynamicImportRefsFromJs includes side-effect stylesheet imports", () => {
  const source = 'import"./async.css";\n';
  assert.deepEqual(dynamicImportRefsFromJs(source), ["./async.css"]);
});

test("cssUrlRefsFromStylesheet collects relative font and asset urls", () => {
  const css =
    "@font-face{font-family:mark;src:url(./fonts/os-logo.woff2)}.x{background:url(/OpenSesame/assets/bg.png)}";
  assert.deepEqual(cssUrlRefsFromStylesheet(css), [
    "./fonts/os-logo.woff2",
    "/OpenSesame/assets/bg.png",
  ]);
});

test("listStagedShellAssetPaths follows url() dependencies from shell CSS", () => {
  const { root, dist } = stageDist();
  try {
    mkdirSync(join(dist, "assets", "fonts"), { recursive: true });
    writeFileSync(join(dist, "assets", "fonts", "os-logo.woff2"), "font");
    writeFileSync(
      join(dist, "assets", "app.css"),
      '@font-face{src:url("./fonts/os-logo.woff2")}',
    );
    const paths = listStagedShellAssetPaths(dist, pagesBase).map((p) =>
      p.replace(`${dist}/`, ""),
    );
    assert.ok(paths.includes("assets/fonts/os-logo.woff2"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("dynamicImportRefsFromJs keeps Vite assets/*.js literals dist-relative", () => {
  const source = 'const m={"assets/app-root.js":1};\n';
  assert.deepEqual(dynamicImportRefsFromJs(source), ["assets/app-root.js"]);
});

test("listStagedShellAssetPaths includes Vite dependency-table CSS for boot chunks", () => {
  const { root, dist } = stageDist();
  try {
    writeFileSync(
      join(dist, "assets", "app-root.css"),
      "body{color:CanvasText}\n",
    );
    writeFileSync(
      join(dist, "assets", "main.js"),
      'const __vite__mapDeps=()=>["assets/app-root.js","assets/app-root.css"];\n',
    );
    writeFileSync(join(dist, "assets", "app-root.js"), "export const x = 1;\n");
    writeFileSync(
      join(dist, "index.html"),
      '<script type="module" src="/OpenSesame/assets/main.js"></script>',
    );
    const paths = listStagedShellAssetPaths(dist, pagesBase).map((p) =>
      p.replace(`${dist}/`, ""),
    );
    assert.ok(paths.includes("assets/app-root.css"));
    assert.ok(paths.includes("assets/app-root.js"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("listStagedShellAssetPaths includes Vite dependency-table assets under Pages base", () => {
  const { root, dist } = stageDist();
  try {
    writeFileSync(join(dist, "assets", "app-root.js"), "export const x = 1;\n");
    writeFileSync(
      join(dist, "assets", "main.js"),
      'const __vite__mapDeps=()=>["assets/app-root.js"];\n',
    );
    writeFileSync(
      join(dist, "index.html"),
      '<script type="module" src="/OpenSesame/assets/main.js"></script>',
    );
    assert.deepEqual(listStagedShellAssetPaths(dist, pagesBase), [
      join(dist, "assets/main.js"),
      join(dist, "assets/app-root.js"),
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("listStagedShellAssetPaths follows static import from in the entry chunk", () => {
  const { root, dist } = stageDist();
  try {
    writeFileSync(join(dist, "assets", "child.js"), "export const c = 1;\n");
    writeFileSync(
      join(dist, "assets", "main.js"),
      'import { c } from "./child.js";\nexport const m = c;\n',
    );
    writeFileSync(
      join(dist, "index.html"),
      '<script type="module" src="/OpenSesame/assets/main.js"></script>',
    );
    assert.deepEqual(listStagedShellAssetPaths(dist, pagesBase), [
      join(dist, "assets/main.js"),
      join(dist, "assets/child.js"),
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("listStagedShellAssetPaths follows consecutive newline-separated imports", () => {
  const { root, dist } = stageDist();
  try {
    writeFileSync(join(dist, "assets", "child-a.js"), "export const a = 1;\n");
    writeFileSync(join(dist, "assets", "child-b.js"), "export const b = 2;\n");
    writeFileSync(
      join(dist, "assets", "main.js"),
      'import { a } from "./child-a.js"\nimport { b } from "./child-b.js"\n',
    );
    writeFileSync(
      join(dist, "index.html"),
      '<script type="module" src="/OpenSesame/assets/main.js"></script>',
    );
    assert.deepEqual(listStagedShellAssetPaths(dist, pagesBase), [
      join(dist, "assets/main.js"),
      join(dist, "assets/child-a.js"),
      join(dist, "assets/child-b.js"),
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("listStagedShellAssetPaths follows dynamic import() from the entry chunk", () => {
  const { root, dist } = stageDist();
  try {
    writeFileSync(join(dist, "assets", "app-root.js"), "export const x = 1;\n");
    writeFileSync(
      join(dist, "assets", "main.js"),
      'export async function boot(){await import("./app-root.js");}\n',
    );
    writeFileSync(
      join(dist, "index.html"),
      '<script type="module" src="/OpenSesame/assets/main.js"></script>',
    );
    assert.deepEqual(listStagedShellAssetPaths(dist, pagesBase), [
      join(dist, "assets/main.js"),
      join(dist, "assets/app-root.js"),
    ]);
    assert.deepEqual(
      dynamicImportRefsFromJs(
        readFileSync(join(dist, "assets/main.js"), "utf8"),
      ),
      ["./app-root.js"],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
