import assert from "node:assert/strict";
import { batch, pass } from "./recovery-metrics.mjs";

const [original, release, validationFirst, validationFinal, unseen] =
  process.argv.slice(2);
const before = batch(original);
const after = batch(release);
const delayedBefore = validationFirst
  ? batch(validationFirst, 48, 16)
  : undefined;
const delayedAfter = validationFinal
  ? batch(validationFinal, 48, 16)
  : undefined;
const fresh = unseen ? batch(unseen, 64, 16) : undefined;
const gained = [];
const lost = [];
for (const r of after.rows) {
  const previous = before.rows[r.idCase];
  assert.equal(previous.model, r.model);
  if (pass(r) !== pass(previous)) (pass(r) ? gained : lost).push(r.idCase);
}
console.log(
  JSON.stringify(
    { before, after, gained, lost, delayedBefore, delayedAfter, fresh },
    null,
    2,
  ),
);
