import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripVTControlCharacters } from "node:util";

// Consume Playwright's line reporter. Require a verdict for every id and
// retain only synthetic measurements, never arbitrary browser console output.
export function batch(path, start = 0, count = 48) {
  const rows = readFileSync(path, "utf8")
    .split("\n")
    .map(stripVTControlCharacters)
    .filter((line) => line.startsWith('{"model":'))
    .map((line) => JSON.parse(line))
    .filter((row) => row.recovery === true)
    .sort((a, b) => a.idCase - b.idCase);
  assert.deepEqual(
    rows.map((row) => row.idCase),
    Array.from({ length: count }, (_, i) => start + i),
    "Expected distinct consecutive case IDs. Check the runner for setup failures.",
  );
  const successes = rows.filter(pass);
  const latency = (key) => {
    const data = successes.map((r) => r[key]).sort((a, b) => a - b);
    return {
      median: data[Math.ceil(data.length / 2) - 1] ?? null,
      p95: data[Math.ceil(data.length * 0.95) - 1] ?? null,
    };
  };
  const failures = {};
  for (const row of rows) {
    assert.equal(row.requests, 1);
    assert.equal(row.redemptions, 1);
    assert.ok(row.submissions <= 1 && row.attempts <= 1);
    if (!pass(row))
      failures[row.failure || "incomplete"] =
        (failures[row.failure || "incomplete"] ?? 0) + 1;
  }
  return {
    successes: successes.length,
    changed: rows.filter((r) => r.changed).length,
    failures,
    successMs: latency("ms"),
    successArmedMs: latency("armedMs"),
    over10s: rows.filter((r) => r.ms > 10000).length,
    rows,
  };
}

export function pass(row) {
  return (
    row.failure === "" &&
    row.changed &&
    row.submissions === 1 &&
    row.logins === 1 &&
    row.attempts === 1 &&
    Object.keys(row.timings).some((k) => k.endsWith("-promote_candidate"))
  );
}
