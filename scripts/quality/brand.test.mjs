import assert from "node:assert/strict";
import test from "node:test";
import { brandIssues, slogan } from "./brand.mjs";

test("the approved line appears once in the introduction", () => {
  assert.equal(slogan, "A secure vault for you and your agents");
  const file = "apps/pages/public/index.md";
  const intro = `# OpenSesame\n\n${slogan}`;
  assert.deepEqual(brandIssues(file, intro), []);
  for (const bad of [
    intro.toLowerCase(),
    intro.slice(0, -1),
    `${intro}.`,
    `<!--${intro}-->`,
    intro + "\n" + slogan,
    "# OpenSesame\n\nOther\n" + slogan,
  ]) {
    assert.ok(brandIssues(file, bad).length);
  }
});

test("About needs a visible slogan and plain supporting copy", () => {
  const check = (body) => brandIssues("apps/pages/public/about.html", body);
  const intro = `<main>\n<h1>About OpenSesame</h1>\n<p>${slogan}</p>\n</main>`;
  assert.deepEqual(check(intro), []);
  assert.ok(check(intro.replace("<main>", "<main hidden>")).length);
  assert.ok(
    check(intro + '<meta name="description" content="Use an auth broker">')
      .length,
  );
  assert.ok(
    check(intro + `<p>${"word ".repeat(32)}<strong>extra</strong></p>`).length,
  );
});

test("keep brand claims and jargon out of tasks and spoken labels", () => {
  const check = (source) => brandIssues("Task.tsx", source);
  for (const bad of [
    `<p>${slogan}</p>`,
    '<button aria-label="Use WebAuthn"/>',
    "<p>100% secure</p>",
    "const hint = `PRF failed for ${name}`",
  ]) {
    assert.ok(check(bad).length, bad);
  }
  assert.deepEqual(
    check("// PRF\nconst WebAuthn = <p>Try another security key.</p>"),
    [],
  );
});

test("startup, previews and install descriptions reuse the approved line", () => {
  const home = `<meta name="description" content="${slogan}"><meta property="og:description" content="${slogan}"><main class="boot"><p class="boot__lede">${slogan}</p></main>`;
  const check = (html) => brandIssues("apps/pages/index.html", html);
  assert.deepEqual(check(home), []);
  for (const match of home.matchAll(new RegExp(slogan, "g"))) {
    assert.ok(
      check(
        home.slice(0, match.index) + home.slice(match.index + slogan.length),
      ).length,
    );
  }
  for (const file of [
    "apps/pages/pwa-manifest.ts",
    "apps/pages/scripts/build-iwa-manifest.mjs",
  ]) {
    const name = file.endsWith(".ts") ? "pwaManifest" : "manifest";
    const declaration = `const ${name} = {description: "${slogan}"};`;
    assert.deepEqual(brandIssues(file, declaration), []);
    assert.ok(brandIssues(file, `/* ${declaration} */`).length);
    assert.ok(brandIssues(file, `// description: "${slogan}",`).length);
  }
});
