import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { batch, collectBatch, pass } from "./recovery-metrics.mjs";

test("invalid verdicts retain changed cases without leaking raw diagnostics", () => {
  const dir = mkdtempSync(join(tmpdir(), "metrics-"));
  try {
    const path = join(dir, "raw");
    const row = {
      model: "test",
      recovery: true,
      idCase: 200,
      changed: true,
      requests: 1,
      redemptions: 1,
      submissions: 2,
      attempts: 1,
    };
    writeFileSync(
      path,
      [
        "unrelated diagnostic",
        JSON.stringify(row),
        '{"model":"private diagnostic',
      ].join("\n"),
    );
    const result = collectBatch(path, 200, 2);
    assert.equal(result.changed, 1);
    assert.equal(result.rows[0].idCase, 200);
    assert.equal(pass(result.rows[0]), false);
    assert.deepEqual(result.validation, [
      "malformed verdict",
      "case 201: 0 verdicts",
      "case 200: invalid submission or login count",
    ]);
    assert.doesNotMatch(JSON.stringify(result), /diagnostic/);
    assert.throws(() => batch(path, 200, 2));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
