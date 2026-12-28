import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripVTControlCharacters } from "node:util";
import { batch, pass } from "./recovery-metrics.mjs";

const [, , log, confirm, previous] = process.argv;
const unseen = batch(log, 112, 24);
for (const row of unseen.rows) {
  assert.equal(row.standard, true);
  assert.equal(row.transport, "MV3");
  if (pass(row)) {
    assert.equal(row.accountViews, 1);
    assert.equal(row.seq, 10);
  }
}
const ids = [84, 85, 87];
const before = batch(previous, 80, 24).rows.filter((r) =>
  ids.includes(r.idCase),
);
const after = readFileSync(confirm, "utf8")
  .split("\n")
  .map(stripVTControlCharacters)
  .filter((line) => line.startsWith('{"model":'))
  .map((line) => JSON.parse(line))
  .sort((a, b) => a.idCase - b.idCase);
assert.deepEqual(
  after.map((r) => r.idCase),
  ids,
);
for (const row of after) {
  assert.equal(row.requests, 1);
  assert.equal(row.redemptions, 1);
  assert.equal(row.standard, false);
  assert.equal(row.seq, 10);
  assert.ok(pass(row));
}
console.log(
  JSON.stringify(
    {
      scope:
        "Synthetic loopback sites, real MV3 extension, simulated user recovery and approval, mock Host. No site selectors supplied to the standard mode.",
      timing:
        "Milliseconds from simulated user request or arming through promotion. Nearest-rank latency for successes only. Browser and profile setup excluded.",
      regressions: { before, after },
      unseen: {
        ...unseen,
        changedWithoutVerification: unseen.rows
          .filter((r) => r.changed && !pass(r))
          .map((r) => r.idCase),
      },
    },
    null,
    2,
  ),
);
