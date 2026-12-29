import assert from "node:assert/strict";
import { join } from "node:path";
import { crossOriginOpenerPolicy } from "@opensesame/app-core/lib/opener-policy.js";
import { createServer } from "vite";
import { onTestFinished, test } from "vitest";

const base = "/OpenSesame/";
const cases = [
  ["identity/authorize?state=test", "unsafe-none"],
  ["identity/siop?client_id=test", "unsafe-none"],
  ["vault", "same-origin"],
  ["identity", "same-origin"],
  ["identity/authorize-extra", "same-origin"],
  ["identity/siop-extra", "same-origin"],
];

test("SIOP consent keeps a cross-origin opener; other identity routes stay isolated", () => {
  for (const [path, policy] of cases) {
    const pathname = base + path.split("?")[0];
    assert.equal(crossOriginOpenerPolicy(pathname, base), policy, pathname);
  }
});

test("only the local authorization popup may retain a cross-origin opener", {
  timeout: 60_000,
}, async () => {
  const root = join(import.meta.dirname, "..");
  const server = await createServer({
    configFile: join(root, "vite.config.ts"),
    root,
    server: { host: "127.0.0.1", port: 0, preTransformRequests: false },
    optimizeDeps: { noDiscovery: true, include: [] },
    logLevel: "error",
  });
  onTestFinished(() => server.close());
  await server.listen();
  const address = server.httpServer.address();
  assert(address && Object.hasOwn(address, "port"));
  const origin = `http://127.0.0.1:${address.port}${base}`;
  for (const [path, policy] of cases) {
    const response = await fetch(origin + path);
    await response.body?.cancel();
    const headers = response.headers;
    assert.equal(headers.get("cross-origin-opener-policy"), policy, path);
    assert.equal(
      headers.get("cross-origin-embedder-policy"),
      "require-corp",
      path,
    );
  }
});
