import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempDisposable, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "vite";
import { it } from "vitest";
import { terserCache } from "./terser-cache.mjs";
import { zodCsp } from "./zod-csp-plugin.mjs";

async function bundle(plugin, source, options) {
  const { input } = options.rolldownOptions ?? options.rollupOptions;
  const entry = `\0${input}`;
  const fixture = {
    name: "fixture",
    resolveId: (id) => (id === input ? entry : undefined),
    load: (id) => (id === entry ? source : undefined),
  };
  const result = await build({
    root: join(import.meta.dirname, ".."),
    configFile: false,
    publicDir: false,
    logLevel: "silent",
    plugins: [plugin, fixture],
    build: { write: false, ...options },
  });
  return result.output;
}

const schemaSource = `import {z} from "zod";
const schema=z.object({ok:z.boolean()});
export const parsed=schema.parse({ok:true});
export const rejected=!schema.safeParse({ok:"invalid"}).success;`;

function schemaChunk(id) {
  if (id.includes("/node_modules/zod/")) return "schemas";
  if (id.endsWith("/zod-jitless.ts")) return "configuration";
}

function bundledSchema(enabled) {
  const split = { includeDependenciesRecursively: false };
  const groups = [{ ...split, minSize: 0, name: schemaChunk }];
  return bundle(enabled && zodCsp(), schemaSource, {
    target: "esnext",
    minify: true,
    rollupOptions: {
      input: "fixture",
      preserveEntrySignatures: "allow-extension",
      output: { format: "es", codeSplitting: { ...split, groups } },
    },
  });
}

function assertColdSchema(output, enabled) {
  const chunks = output.filter((item) => item.type === "chunk");
  const entry = chunks.find((item) => item.isEntry).fileName;
  const script = `
    import assert from 'node:assert/strict';
    import vm from 'node:vm';
    import {readFileSync} from 'node:fs';
    const {chunks,entry}=JSON.parse(readFileSync(0,'utf8'));
    const context=vm.createContext({}, {codeGeneration:{strings:false,wasm:false}});
    vm.runInContext('globalThis.attempts=0;globalThis.Function=new Proxy(Function,{construct(){attempts++;throw Error("CSP probe");},apply(){attempts++;throw Error("CSP probe");}})',context);
    const modules=new Map(chunks.map(c=>[c.fileName,new vm.SourceTextModule(c.code,{context,identifier:c.fileName})]));
    const main=modules.get(entry);
    await main.link((specifier,ref)=>modules.get(new URL(specifier,'https://fixture/'+ref.identifier).pathname.slice(1)));
    await main.evaluate();
    assert.equal(context.attempts, ${enabled ? 0 : 1});
    assert.equal(context.__zod_globalConfig?.jitless, ${enabled ? "true" : "undefined"});
    assert.equal(main.namespace.parsed.ok,true);
    assert.equal(main.namespace.rejected,true);
  `;
  const args = [
    "--experimental-vm-modules",
    "--input-type=module",
    "-e",
    script,
  ];
  const input = JSON.stringify({ chunks, entry });
  const probe = spawnSync(process.execPath, args, { encoding: "utf8", input });
  assert.equal(probe.status, 0, probe.stderr);
}

it.each([false, true])(
  "cold split schema configuration enabled=%s",
  async (enabled) => {
    assertColdSchema(await bundledSchema(enabled), enabled);
  },
);

it("matches installed core files without transforming unrelated modules", () => {
  const plugin = zodCsp();
  const file = "/repo/node_modules/zod/v4/core/core.js";
  for (const id of [file, `${file}?v=123`, file.replaceAll("/", "\\")]) {
    const result = plugin.transform("original", id);
    assert.ok(result.code.startsWith("import "));
    assert.ok(result.code.endsWith("\noriginal"));
  }
  for (const id of [
    `${file}x`,
    "/repo/zod/v4/core/core.js",
    file.replace("core.js", "util.js"),
  ])
    assert.equal(plugin.transform("original", id), null);
});

it("minifier cache preserves bytes, repairs damage and keys code and options", async () => {
  await using temp = await mkdtempDisposable(join(tmpdir(), "pages-minify-"));
  const dir = temp.path;
  async function render(cache, value = 1, passes = 4) {
    const source = `console.log(${value});`;
    const output = await bundle(terserCache(cache), source, {
      minify: "terser",
      terserOptions: { compress: { passes } },
      rolldownOptions: { input: "entry" },
    });
    return output[0].code;
  }
  const reference = await render(undefined);
  assert.equal(await render(dir), reference);
  const [ns] = await readdir(dir);
  const [key] = await readdir(join(dir, ns));
  const path = join(dir, ns, key);
  assert.equal(await render(dir), reference);
  const corrupt = { code: "corrupt", checksum: "wrong" };
  await writeFile(path, JSON.stringify(corrupt));
  assert.equal(await render(dir), reference);
  assert.notEqual(await render(dir, 2), reference);
  assert.equal((await readdir(join(dir, ns))).length, 2);
  await render(dir, 2, 1);
  assert.equal((await readdir(dir)).length, 2);
}, 30000);
