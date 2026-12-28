import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { batch, pass } from "./recovery-metrics.mjs";

function summarize(path, rust) {
  const data = batch(path, 136, 24);
  const unreconciled = [];
  const designs = new Set();
  for (const row of data.rows) {
    assert.equal(row.transport, "MV3");
    assert.equal(row.standard, true);
    assert.equal(row.model, "reset-cua/deepsets-int8-v1");
    assert.equal(row.executor, rust ? "rotation-web" : undefined);
    designs.add(row.site);
    if (pass(row)) {
      assert.equal(row.accountViews, 1);
      assert.equal(row.seq, row.idCase < 140 ? 9 : 10);
      for (const event of [
        "request",
        "redemption",
        "POST/change",
        "POST/login",
        "account",
      ])
        assert.ok(Number.isFinite(row.timings[event]));
      if (/^(push-approval|combined)/.test(row.site)) {
        assert.ok(row.timings.challenge < row.timings.approval);
        assert.ok(row.timings.approval <= row.timings.account);
      }
      if (/^(session-exchange|combined)/.test(row.site))
        assert.ok(row.timings.exchange <= row.timings.account);
    } else if (row.changed) unreconciled.push(row.idCase);
  }
  assert.equal(designs.size, 24);
  return { ...data, unreconciled };
}
const [first, repeat, held, worker = ".output/chrome-mv3/background.js"] =
  process.argv.slice(2);
const heldOut = batch(held, 160, 12);
const supported = heldOut.rows.slice(0, 8);
const unsupported = heldOut.rows.slice(8);
for (const row of heldOut.rows) {
  assert.equal(row.executor, "rotation-web");
  assert.equal(row.model, "reset-cua/deepsets-int8-v1");
  assert.equal(row.standard, true);
  assert.equal(row.transport, "MV3");
}
for (const row of supported) {
  if (!pass(row)) continue;
  assert.equal(row.accountViews, 1);
  assert.equal(row.loginViews, 2);
  assert.equal(row.seq, (row.idCase - 160) % 3 === 0 ? 9 : 10);
  if ([162, 165].includes(row.idCase))
    assert.ok(row.timings.challenge < row.timings.approval);
  if ([161, 165, 166].includes(row.idCase))
    assert.ok(row.timings.exchange <= row.timings.account);
}
for (const row of unsupported) {
  assert.equal(row.failure, "failed generate_candidate");
  assert.equal(row.changed, false);
  assert.equal(row.submissions, 0);
  assert.equal(row.attempts, 0);
  assert.equal(row.loginViews, 1);
}
const unreconciled = heldOut.rows
  .filter((r) => r.changed && !pass(r))
  .map((r) => r.idCase);
const report = {
  worker: createHash("sha256").update(readFileSync(worker)).digest("hex"),
  scope:
    "Six replay configurations in four languages, eight fresh cookie-bound variants and four unsupported controls. Shared recovery protocol and synthetic email inbox. Approval simulated. Fresh Chrome profiles. HTTP and backup test doubles. Times exclude profile setup.",
  heldOut: {
    ...heldOut,
    unsupportedStops: unsupported.length,
    eligible: supported.length,
    unreconciled,
  },
  fixtureReplay: summarize(first, false),
  rustReplay: summarize(repeat, true),
};
console.log(JSON.stringify(report, null, 2));
if (
  unreconciled.length ||
  report.fixtureReplay.unreconciled.length ||
  report.rustReplay.unreconciled.length
)
  process.exitCode = 1;
