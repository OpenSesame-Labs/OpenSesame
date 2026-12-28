import assert from "node:assert/strict";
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
const [first, repeat] = process.argv.slice(2);
const report = {
  worker: "c46c61b07dadf130b96fbf446d795a680df62469d66ebff6a7c76c28aad41293",
  scope:
    "Six synthetic configurations in four languages. Shared recovery protocol and synthetic email inbox. Approval simulated. Fresh Chrome profiles. HTTP and backup test doubles. Times exclude profile setup.",
  firstVisit: summarize(first, false),
  rustReplay: summarize(repeat, true),
};
console.log(JSON.stringify(report, null, 2));
if (
  report.firstVisit.unreconciled.length ||
  report.rustReplay.unreconciled.length
)
  process.exitCode = 1;
