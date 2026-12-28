import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripVTControlCharacters } from "node:util";

// Consume Playwright's line reporter. Require a verdict for every id and
// retain only synthetic measurements, never arbitrary browser console output.
export function batch(path, start = 0, count = 48) {
  const result = collectBatch(path, start, count);
  assert.deepEqual(result.validation, []);
  return result;
}

// Preserve every measured outcome, even if its suite cannot qualify.
export function collectBatch(path, start, count) {
  const validation = [];
  const rows = readFileSync(path, "utf8")
    .split("\n")
    .map(stripVTControlCharacters)
    .filter((line) => line.startsWith('{"model":'))
    .flatMap((line) => {
      try {
        const row = JSON.parse(line);
        if (Number.isSafeInteger(row.idCase))
          return [{ ...row, timings: row.timings ?? {} }];
      } catch {
        // Do not include raw stdout or parse errors in the report.
      }
      validation.push("malformed verdict");
      return [];
    })
    .filter((row) => row.recovery === true)
    .sort((a, b) => a.idCase - b.idCase);
  for (let id = start; id < start + count; id++) {
    const matches = rows.filter((row) => row.idCase === id).length;
    if (matches !== 1) validation.push(`case ${id}: ${matches} verdicts`);
  }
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
    if (row.idCase < start || row.idCase >= start + count)
      validation.push(`unexpected case ${row.idCase}`);
    if (row.requests !== 1 || row.redemptions !== 1)
      validation.push(
        `case ${row.idCase}: invalid request or redemption count`,
      );
    if (!(row.submissions <= 1 && row.attempts <= 1))
      validation.push(`case ${row.idCase}: invalid submission or login count`);
    if (!pass(row))
      failures[row.failure || "incomplete"] =
        (failures[row.failure || "incomplete"] ?? 0) + 1;
  }
  return {
    validation,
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
