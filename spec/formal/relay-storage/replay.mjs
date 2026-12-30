// Replays every Lean case against the shipped SQL in PostgreSQL (PGlite).
// Usage: node replay.mjs VECTORS.tsv SCHEMA.sql
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const [vectors, schema] = process.argv.slice(2);
const rows = readFileSync(vectors, "utf8")
  .trim()
  .split("\n")
  .map((line) => line.split("\t"));
const group = (kind, count) => {
  const found = rows.filter((row) => row[0] === kind);
  assert.equal(found.length, count, `${kind} cases`);
  return found.map((row) => row.slice(1));
};

const TOKENS = { read: "reader", write: "writer", unknown: "stranger" };
const SID = "00000000-0000-4000-8000-000000000001";
const payload = (seq) => String(seq).padStart(40, "x");
const db = new PGlite();
// Supabase provides these roles and Cron; nothing here runs the schedule.
await db.exec(`create role anon; create role authenticated; create schema cron;
create function cron.schedule(text,text,text) returns bigint
language sql as 'select 1::bigint';`);
await db.exec(readFileSync(schema, "utf8"));
for (const purpose of ["read", "write"])
  await db.query("insert into relay.credentials values($1,$2)", [
    purpose,
    createHash("sha256").update(TOKENS[purpose]).digest("hex"),
  ]);

/** Run one case and undo it. One transaction has one clock, so ages are exact. */
async function trial(body) {
  let result;
  await db.transaction(async (tx) => {
    result = await body(tx);
    await tx.rollback();
  });
  return result;
}

async function call(tx, op, args, token = op === "write" ? "write" : "read") {
  const headers = TOKENS[token] ? { "x-relay-token": TOKENS[token] } : {};
  await tx.query("select set_config('request.headers',$1,true)", [
    JSON.stringify(headers),
  ]);
  const slots = args.map((_, i) => `$${i + 1}`).join();
  const text = `select * from public.relay_${op}(${slots})`;
  return (await tx.query(text, args)).rows;
}

async function asAnon(tx, op, args) {
  await tx.exec("set local role anon");
  const out = await call(tx, op, args);
  await tx.exec("reset role");
  return out;
}

const session = (tx, age, report = false) =>
  tx.query(
    "insert into relay.sessions values($1,now()-make_interval(secs=>$2),$3)",
    [SID, Number(age), report],
  );
const event = (tx, seq) =>
  tx.query("insert into relay.events values($1,$2,$3)", [
    SID,
    seq,
    payload(seq),
  ]);

const ARGS = {
  write: [SID, 5, payload(5), "address", "address", false],
  list: [30, 200],
  read: [SID],
};

for (const [role, token, op, admitted] of group("access", 24)) {
  const code = await trial(async (tx) => {
    await tx.exec(`set local role ${role}`);
    return call(tx, op, ARGS[op], token);
  }).then(
    () => "admitted",
    (error) => error.code,
  );
  const expected = admitted === "1" ? "admitted" : "42501";
  assert.equal(code, expected, `access ${role} ${token} ${op}`);
}

for (const row of group("write", 1260)) {
  const [rate, age, others, reports, quota, report, taken, code] = row;
  const independent = report === "1";
  const fresh = "y".repeat(40);
  const [answer, stored] = await trial(async (tx) => {
    await tx.query(
      `insert into relay.sessions select gen_random_uuid(),now(),n<=$2
       from generate_series(1,$1) n`,
      [Number(others), Number(reports)],
    );
    if (age !== "-") await session(tx, age, independent);
    if (taken === "1") await event(tx, 5);
    const started = `${independent ? "reports" : "sessions"}:address`;
    for (const [bucket, hits] of [
      ["rate:address", rate],
      [started, quota],
    ])
      await tx.query("insert into relay.buckets values($1,$2,now())", [
        bucket,
        Number(hits),
      ]);
    const [out] = await asAnon(tx, "write", [
      SID,
      5,
      fresh,
      "address",
      "address",
      independent,
    ]);
    const kept = await tx.query(
      "select 1 from relay.events where id=$1 and ciphertext=$2",
      [SID, fresh],
    );
    return [out.relay_write, kept.rows.length];
  });
  assert.equal(String(answer), code, `write ${row}`);
  assert.equal(stored, code === "204" ? 1 : 0, `write keeps ${row}`);
}

for (const [age, window, listed] of group("list", 48)) {
  const found = await trial(async (tx) => {
    await session(tx, age);
    return asAnon(tx, "list", [Number(window), 200]);
  });
  assert.equal(String(found.length), listed, `list ${age} s in ${window} min`);
}

for (const [age, before, after, held] of group("append", 8)) {
  const out = await trial(async (tx) => {
    await session(tx, age);
    for (const seq of [3, 7]) await event(tx, seq);
    const first = await asAnon(tx, "read", ARGS.read);
    await asAnon(tx, "write", ARGS.write);
    const { rows: now } = await tx.query(
      "select extract(epoch from now()-started)::int age from relay.sessions",
    );
    const last = await asAnon(tx, "read", ARGS.read);
    return [first.length, now[0].age, last.length].map(String);
  });
  assert.deepEqual(out, [before, after, held], `append at ${age} s`);
}

const { rows: reach } = await db.query(`
  select rolname from pg_roles where rolname in ('anon','authenticated')
  and has_schema_privilege(rolname,'relay','usage')`);
assert.deepEqual(reach, [], "no client role can use the relay schema");
console.log(`replayed ${rows.length} Lean cases`);
