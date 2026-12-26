import assert from "node:assert/strict";
import { test } from "vitest";
import { allowedUrl } from "./scan-fill-walk.mjs";

const origin = "http://127.0.0.1:4173";

test("allows the test server and its loopback alias on that port only", () => {
  assert.equal(allowedUrl(`${origin}/OpenSesame/`, origin), true);
  assert.equal(allowedUrl("http://localhost:4173/OpenSesame/", origin), true);
  assert.equal(allowedUrl("blob:http://127.0.0.1:4173/abc", origin), true);
  assert.equal(allowedUrl("data:image/png;base64,aaaa", origin), true);
  assert.equal(allowedUrl("http://127.0.0.1:9999/evil", origin), false);
  assert.equal(allowedUrl("http://localhost:80/", origin), false);
  assert.equal(allowedUrl("https://127.0.0.1:4173/", origin), false);
  assert.equal(
    allowedUrl("https://cdn.jsdelivr.net/npm/tesseract.js", origin),
    false,
  );
});
