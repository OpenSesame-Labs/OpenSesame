import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "vite";
import { test } from "vitest";
import { terserCache } from "./terser-cache.mjs";

test("minifier cache preserves bytes, repairs damage and keys code and options", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pages-minify-"));
  const root = join(import.meta.dirname, "..");
  async function render(cache, value = 1, passes = 4) {
    const result = await build({
      root,
      configFile: false,
      publicDir: false,
      logLevel: "silent",
      plugins: [
        terserCache(cache),
        {
          name: "fixture",
          resolveId(id) {
            if (id === "entry") return "\0entry";
          },
          load(id) {
            if (id === "\0entry") return `console.log(${value});`;
          },
        },
      ],
      build: {
        write: false,
        minify: "terser",
        terserOptions: { compress: { passes } },
        rolldownOptions: { input: "entry" },
      },
    });
    return result.output[0].code;
  }
  try {
    const reference = await render(undefined);
    assert.equal(await render(dir), reference);
    const [ns] = await readdir(dir);
    const [key] = await readdir(join(dir, ns));
    const path = join(dir, ns, key);
    assert.equal(await render(dir), reference);
    await writeFile(
      path,
      JSON.stringify({ code: "corrupt", checksum: "wrong" }),
    );
    assert.equal(await render(dir), reference);
    assert.notEqual(await render(dir, 2), reference);
    assert.equal((await readdir(join(dir, ns))).length, 2);
    await render(dir, 2, 1);
    assert.equal((await readdir(dir)).length, 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 30000);
