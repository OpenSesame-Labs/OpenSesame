import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const root = fileURLToPath(new URL("../../../../../", import.meta.url));

// The entry exports `attestPeer`, which turns a TLS socket into a verified
// peer. Only the proofs that compare it with the Lean model may import it.
it("is imported by the session proofs and by nothing else", () => {
  const importers = execFileSync(
    "git",
    [
      "grep",
      "-lE",
      "control-plane/session-proof|session-proof\\.test-support",
      "--",
      "*.ts",
      "*.tsx",
      "*.mts",
      "*.js",
      "*.mjs",
      ":!:**/session-proof-importers.test.ts",
    ],
    { cwd: root, encoding: "utf8" },
  );
  expect(importers.trim().split("\n")).toEqual([
    "spec/formal/auth/session-conformance.test.ts",
  ]);
});
