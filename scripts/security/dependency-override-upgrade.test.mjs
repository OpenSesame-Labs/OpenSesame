// scripts/security/dependency-override-upgrade.test.mjs
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { nodeResolve } from "@rollup/plugin-node-resolve";
import { rollup } from "rollup";
import { isFunction } from "../lib/json-boundary.mjs";

test("the actual Rollup resolver selects package exports with the supported deepmerge", async () => {
  const temp = await mkdtemp(join(tmpdir(), "opensesame-node-resolve-"));
  try {
    const dependency = join(temp, "node_modules", "resolver-fixture");
    await mkdir(dependency, { recursive: true });
    await writeFile(
      join(dependency, "package.json"),
      JSON.stringify({
        name: "resolver-fixture",
        type: "module",
        exports: {
          ".": { browser: "./browser.js", default: "./default.js" },
        },
      }),
    );
    await writeFile(
      join(dependency, "browser.js"),
      'export default "browser-export";\n',
    );
    await writeFile(
      join(dependency, "default.js"),
      'export default "default-export";\n',
    );
    const entry = join(temp, "index.js");
    await writeFile(
      entry,
      'import value from "resolver-fixture"; export { value };\n',
    );
    const bundle = await rollup({
      input: entry,
      plugins: [nodeResolve({ browser: true })],
    });
    try {
      const { output } = await bundle.generate({ format: "es" });
      assert.match(output[0].code, /browser-export/);
      assert.doesNotMatch(output[0].code, /default-export/);
    } finally {
      await bundle.close();
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

// scripts/security/dependency-edge-compatibility.test.mjs
import assert2 from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire as createRequire2 } from "node:module";
import { connect } from "node:net";
import { dirname, join as join2, resolve as resolve2 } from "node:path";
import { test as test2 } from "node:test";

var root2 = resolve2(import.meta.dirname, "../..");
var require2 = createRequire2(import.meta.url);
var lock = JSON.parse(readFileSync(join2(root2, "package-lock.json"), "utf8"));
var manifest = JSON.parse(readFileSync(join2(root2, "package.json"), "utf8"));
var packageAt = (path) => lock.packages[path];
test2(
  "Noble consumers resolve compatible reviewed primitive versions",
  async () => {
    const exact20Consumers = [
      "node_modules/@scure/bip39/node_modules/@noble/hashes",
      "node_modules/nostr-tools/node_modules/@noble/curves",
      "node_modules/nostr-tools/node_modules/@noble/hashes",
    ];
    for (const path of exact20Consumers)
      assert2.equal(packageAt(path)?.version, "2.0.1", path);
    const bip32 = packageAt("node_modules/@scure/bip32");
    for (const name of ["@noble/curves", "@noble/hashes"]) {
      assert2.equal(bip32.dependencies[name], "2.4.0", name);
      assert2.equal(packageAt(`node_modules/${name}`).version, "2.4.0", name);
    }
    const postQuantum = packageAt("node_modules/@noble/post-quantum");
    assert2.equal(
      postQuantum.resolved,
      "file:patches/vendor/noble-post-quantum-0.5.4.tgz",
    );
    assert2.deepEqual(postQuantum.dependencies, {
      "@noble/curves": "2.4.0",
      "@noble/hashes": "2.4.0",
    });
    const { ml_kem768 } = await import("@noble/post-quantum/ml-kem.js");
    const keys = ml_kem768.keygen();
    const encapsulated = ml_kem768.encapsulate(keys.publicKey);
    assert2.deepEqual(
      ml_kem768.decapsulate(encapsulated.cipherText, keys.secretKey),
      encapsulated.sharedSecret,
    );
    const { HDKey } = await import("@scure/bip32");
    assert2.equal(
      HDKey.fromMasterSeed(new Uint8Array(32).fill(7)).derive("m/0'/1")
        .publicKey.length,
      33,
    );
    const { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent } =
      await import("nostr-tools");
    const secret = generateSecretKey();
    const event = finalizeEvent(
      { kind: 1, created_at: 1, tags: [], content: "compatibility" },
      secret,
    );
    assert2.equal(event.pubkey, getPublicKey(secret));
    assert2.equal(verifyEvent(event), true);
  },
);
test2(
  "node-turn declares and loads the fixed YAML and logging releases",
  () => {
    const turn = packageAt("node_modules/node-turn");
    assert2.equal(turn.resolved, "file:patches/vendor/node-turn-0.0.6.tgz");
    assert2.deepEqual(turn.dependencies, {
      crc: "~3.8.0",
      "js-yaml": "3.15.2",
      log4js: "6.4.0",
    });
    const turnRequire = createRequire2(require2.resolve("node-turn"));
    assert2.equal(
      turnRequire("js-yaml").safeLoad("enabled: true").enabled,
      true,
    );
    assert2.equal(
      isFunction(turnRequire("log4js").getLogger("turn").info),
      true,
    );
    assert2.equal(isFunction(turnRequire("node-turn")), true);
  },
);
function rawRequest(port, target) {
  return new Promise((resolveResponse, reject) => {
    const socket = connect(port, "127.0.0.1");
    let response = "";
    socket.setEncoding("utf8");
    socket.once("error", reject);
    socket.on("data", (chunk) => {
      response += chunk;
    });
    socket.once("end", () => resolveResponse(response));
    socket.once("connect", () => {
      socket.end(`GET ${target} HTTP/1.1\r
Host: localhost\r
Connection: close\r
\r
`);
    });
  });
}
test2(
  "Promptfoo uses genuine fixed Hono and keeps its CJS and ESM APIs",
  async () => {
    const promptfooLock = packageAt("node_modules/promptfoo");
    const honoLock = packageAt(
      "node_modules/promptfoo/node_modules/@hono/node-server",
    );
    assert2.equal(promptfooLock.version, "0.128.0");
    assert2.equal(
      promptfooLock.resolved,
      "https://registry.npmjs.org/promptfoo/-/promptfoo-0.128.0.tgz",
    );
    assert2.equal(
      promptfooLock.integrity,
      "sha512-+c17BKaVzPvDZsBDt6JK8RB3v/ll2Wu9y3dNmIYLFEpovl2Z5CHbK3C+ErdWaEqIzo2Tsu8JHddge6oB7aRTeg==",
    );
    assert2.equal(manifest.overrides.promptfoo["@hono/node-server"], "2.1.11");
    assert2.equal(honoLock.version, "2.1.11");
    assert2.equal(
      honoLock.resolved,
      "https://registry.npmjs.org/@hono/node-server/-/node-server-2.1.11.tgz",
    );
    assert2.equal(
      honoLock.integrity,
      "sha512-KzKz9vl4vvr1vgLHamj+g5uonbrj5NwAdO3yzOS6cd2HjALVeOgTgeZOyAzNxejbkfOOPIcvuf/Tg8l1pEFLog==",
    );
    assert2.equal(
      packageAt("node_modules/promptfoo").dependencies.zod,
      "^4.6.7",
    );
    assert2.equal(packageAt("node_modules/zod").version, "4.6.7");
    const promptfooRequire = createRequire2(require2.resolve("promptfoo"));
    const honoEntry = promptfooRequire.resolve("@hono/node-server");
    const honoPackage = JSON.parse(
      readFileSync(join2(dirname(dirname(honoEntry)), "package.json"), "utf8"),
    );
    assert2.equal(honoPackage.version, "2.1.11");
    const cjs = promptfooRequire("promptfoo");
    const esm = await import("promptfoo");
    assert2.equal(isFunction(cjs.evaluate), true);
    assert2.equal(isFunction(esm.evaluate), true);
    assert2.deepEqual(
      cjs.AssertionSchema.parse({ type: "equals", value: "ok" }),
      {
        type: "equals",
        value: "ok",
      },
    );
    const { createAdaptorServer } = promptfooRequire("@hono/node-server");
    const server = createAdaptorServer({
      fetch: (request) => new Response(request.url),
    });
    await new Promise((resolveListen, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolveListen);
    });
    try {
      const { port } = server.address();
      assert2.match(
        await rawRequest(port, "/ordinary/path"),
        /^HTTP\/1\.1 200 /,
      );
      assert2.match(
        await rawRequest(port, "/safe\\..\\admin"),
        /^HTTP\/1\.1 400 /,
      );
    } finally {
      await new Promise((resolveClose) => server.close(resolveClose));
    }
  },
);
test2(
  "the audited edge set has only Promptfoo's explicit safe override",
  () => {
    const promptfoo = packageAt("node_modules/promptfoo");
    assert2.equal(promptfoo.version, "0.128.0");
    assert2.equal(promptfoo.dependencies["@hono/node-server"], "2.1.11");
    assert2.equal(manifest.overrides.promptfoo["@hono/node-server"], "2.1.11");
    assert2.equal(
      packageAt("node_modules/promptfoo/node_modules/@hono/node-server")
        .version,
      "2.1.11",
    );
    assert2.equal(promptfoo.dependencies.zod, "^4.6.7");
    assert2.equal(packageAt("node_modules/zod").version, "4.6.7");
    assert2.equal(
      packageAt("node_modules/node-turn").dependencies["js-yaml"],
      packageAt("node_modules/js-yaml").version,
    );
    assert2.equal(
      packageAt("node_modules/node-turn").dependencies.log4js,
      packageAt("node_modules/log4js").version,
    );
  },
);

// scripts/security/minimatch-consumer-compatibility.test.mjs
import assert4 from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync as readFileSync3,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire as createRequire4 } from "node:module";
import { tmpdir as tmpdir2 } from "node:os";
import { join as join4 } from "node:path";
import { test as test4 } from "node:test";

var require3 = createRequire4(import.meta.url);
var readdirGlob = require3("readdir-glob");
var { FileList } = require3("filelist");
test4(
  "both consumers resolve the fixed 5.x matcher and 2.x brace expansion",
  () => {
    for (const consumer of ["filelist", "readdir-glob"]) {
      const local = createRequire4(require3.resolve(consumer));
      const minimatchPath = local.resolve("minimatch/package.json");
      const minimatch = JSON.parse(readFileSync3(minimatchPath, "utf8"));
      const bracePath = createRequire4(minimatchPath).resolve(
        "brace-expansion/package.json",
      );
      const brace = JSON.parse(readFileSync3(bracePath, "utf8"));
      assert4.equal(minimatch.version, "5.1.9");
      assert4.equal(brace.version, "2.1.8");
    }
  },
);
function fixture() {
  const root4 = mkdtempSync(join4(tmpdir2(), "glob-consumer-"));
  mkdirSync(join4(root4, "a"));
  mkdirSync(join4(root4, "src"));
  writeFileSync(join4(root4, "a", "b"), "content");
  writeFileSync(join4(root4, "src", "a.js"), "content");
  writeFileSync(join4(root4, "src", "a.test.js"), "content");
  writeFileSync(join4(root4, "src", "notes.md"), "content");
  return root4;
}
function read(root4, options) {
  return new Promise((resolve4, reject) => {
    readdirGlob(root4, options, (error, paths) => {
      if (error) reject(error);
      else resolve4(paths.sort());
    });
  });
}
test4(
  "readdir-glob retains minimatch 5 behavior for noglobstar and parent segments",
  async () => {
    const root4 = fixture();
    try {
      assert4.deepEqual(
        await read(root4, {
          pattern: "a/**/../b",
          noglobstar: true,
          nodir: true,
        }),
        [],
      );
      assert4.deepEqual(
        await read(root4, {
          pattern: ["**/*.js", "**/*.md"],
          ignore: "**/*.test.js",
          nodir: true,
        }),
        ["src/a.js", "src/notes.md"],
      );
    } finally {
      rmSync(root4, { recursive: true, force: true });
    }
  },
);
test4(
  "filelist still includes and excludes matches with the compatible matcher",
  () => {
    const root4 = fixture();
    const previous = process.cwd();
    try {
      process.chdir(root4);
      const list = new FileList();
      list.include("src/**/*.{js,md}").exclude("**/*.test.js");
      assert4.deepEqual(list.toArray().sort(), ["src/a.js", "src/notes.md"]);
    } finally {
      process.chdir(previous);
      rmSync(root4, { recursive: true, force: true });
    }
  },
);
