/**
 * An override moves these packages past the range they declare, because no
 * release inside that range is fixed or because the workspace keeps one copy.
 * `scripts/audit/cve-lite-reviewed-edges.json` records each edge and the audit
 * gate proves its ground. These tests prove the consumer still works. Workbox
 * and Stryker are exercised in `removed-dependencies.test.mjs`, and
 * SimpleWebAuthn in `packages/auth-upstream`.
 */
import assert from "node:assert/strict";
import { createHash, X509Certificate } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const cmake = createRequire(require.resolve("cmake-js/package.json"));

async function serve(body, use) {
  const server = createServer((_request, response) => response.end(body));
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  try {
    await use(`http://127.0.0.1:${server.address().port}/headers.tar.gz`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("cmake-js checks and unpacks a header archive with the fixed tar", async () => {
  const tar = cmake("tar");
  const Downloader = cmake("./lib/downloader.js");
  const root = mkdtempSync(join(tmpdir(), "opensesame-cmake-"));
  try {
    mkdirSync(join(root, "in/node-v1/include"), { recursive: true });
    writeFileSync(join(root, "in/node-v1/include/node.h"), "#pragma once\n");
    writeFileSync(join(root, "in/node-v1/README"), "not a header");
    await tar.create(
      { cwd: join(root, "in"), file: join(root, "a.tgz"), gzip: true },
      ["node-v1"],
    );
    const archive = readFileSync(join(root, "a.tgz"));
    const sum = createHash("sha256").update(archive).digest("hex");
    await serve(archive, async (url) => {
      const options = {
        hash: "sha256",
        sum,
        cwd: join(root, "out"),
        strip: 1,
        filter: (path) => !path.endsWith("README"),
      };
      mkdirSync(options.cwd);
      const downloader = new Downloader({ silent: true });
      assert.equal(await downloader.downloadTgz(url, options), sum);
      assert.equal(
        readFileSync(join(root, "out/include/node.h"), "utf8"),
        "#pragma once\n",
      );
      assert.equal(existsSync(join(root, "out/README")), false);
      await assert.rejects(
        downloader.downloadTgz(url, { ...options, sum: "0".repeat(64) }),
        /SHA256 sum of download/,
      );
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the tar that cmake-js loads does not write through an archived link", async () => {
  const tar = cmake("tar");
  const root = mkdtempSync(join(tmpdir(), "opensesame-cmake-link-"));
  try {
    for (const name of ["in", "out", "outside"]) mkdirSync(join(root, name));
    symlinkSync(join(root, "outside"), join(root, "in/link"));
    await tar.create(
      { cwd: join(root, "in"), file: join(root, "a.tar"), preservePaths: true },
      ["link"],
    );
    await tar.extract({ cwd: join(root, "out"), file: join(root, "a.tar") });
    assert.equal(existsSync(join(root, "out/link")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("linkedom parses, queries and serialises with htmlparser2 12", () => {
  const { parseHTML } = createRequire(
    new URL("../../packages/agent-sandboxes/package.json", import.meta.url),
  )("linkedom");
  const { document } = parseHTML(
    "<!doctype html><body><form action='/reset?a=1&amp;b=2'><p>One<p>Two" +
      "<input name=email required value='a&quot;b'><br><textarea>&lt;x></textarea></form>",
  );
  assert.equal(document.querySelectorAll("form p").length, 2);
  assert.equal(
    document.querySelector("form").getAttribute("action"),
    "/reset?a=1&b=2",
  );
  const input = document.querySelector("input[name=email]");
  assert.equal(input.getAttribute("value"), 'a"b');
  assert.equal(input.hasAttribute("required"), true);
  assert.equal(document.querySelector("textarea").textContent, "<x>");
});

test("selfsigned issues a certificate through the shared x509 and asn1js copies", async () => {
  const idp = createRequire(
    new URL("../../tools/mock-upstream-idp/package.json", import.meta.url),
  );
  // x509 3 needs the polyfill first; the IdP's entry point loads it too.
  idp("reflect-metadata");
  const { generate } = idp("selfsigned");
  const pair = await generate([{ name: "commonName", value: "localhost" }], {
    keySize: 2048,
    algorithm: "sha256",
    extensions: [
      { name: "subjectAltName", altNames: [{ type: 2, value: "localhost" }] },
    ],
  });
  const certificate = new X509Certificate(pair.cert);
  assert.equal(certificate.subject, "CN=localhost");
  assert.equal(certificate.checkHost("localhost"), "localhost");
  assert.equal(certificate.checkHost("example.invalid"), undefined);
  assert.equal(certificate.verify(certificate.publicKey), true);
});
