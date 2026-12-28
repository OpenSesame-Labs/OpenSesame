#!/usr/bin/env node
/**
 * Compose one canvas's artboards from its `_style.css` + `parts/<Name>.html`.
 * Every source-based canvas here is built with it: run it from that canvas's
 * own directory, or name the directory.
 *
 * Every artboard carries the whole design system in its own `<helmet>` — a
 * Design Component is one self-contained file, and the canvas has no shared
 * stylesheet. Repeating 600 lines of tokens by hand six times is how six
 * artboards drift into six different greys, so the shared block is written
 * once here and stamped into each `.dc.html` at build time.
 *
 *   node ../auth-flow/build.mjs
 *
 * `parts/<Name>.html` holds only what differs: the markup inside `<x-dc>`,
 * optionally followed by a `<script data-dc-script …>` logic block. The
 * generated `<Name>.dc.html` files are what `seed-canvas.mjs` reads, and they
 * are ignored build outputs. Reconcile editor extraction into `parts/` and
 * `_style.css`, then rebuild before seeding; commit only those inputs.
 */

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const here = resolve(process.argv[2] ?? ".");
const style = readFileSync(join(here, "_style.css"), "utf8").trimEnd();

// `@icon(name, size)` in a part becomes the app's own glyph — the paths in
// `icons.json` are lifted from `apps/pages/src/components/Icons.tsx` — so an
// artboard never draws an icon the product does not have, and never draws the
// same lock four slightly different ways.
// Only a canvas that draws them keeps an `icons.json`.
const iconFile = join(here, "icons.json");
const icons = existsSync(iconFile)
  ? JSON.parse(readFileSync(iconFile, "utf8"))
  : {};
function withIcons(markup) {
  return markup.replace(/@icon\((\w+)(?:,\s*(\d+))?\)/g, (_, name, size = "16") => {
    const body = icons[name];
    if (!body) throw new Error(`icons.json has no "${name}"`);
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  });
}

const parts = readdirSync(join(here, "parts"))
  .filter((name) => name.endsWith(".html"))
  .sort();

for (const part of parts) {
  const name = part.replace(/\.html$/, "");
  const body = readFileSync(join(here, "parts", part), "utf8").trim();
  const [markup, ...rest] = body.split("<script data-dc-script");
  const logic = rest.length
    ? `\n<script data-dc-script${rest.join("<script data-dc-script")}`
    : "";
  const page = `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
  <style>
${style}
  </style>
</helmet>
${withIcons(markup.trim())}
</x-dc>${logic}
</body>
</html>
`;
  writeFileSync(join(here, `${name}.dc.html`), page);
  console.log(`wrote ${name}.dc.html`);
}
