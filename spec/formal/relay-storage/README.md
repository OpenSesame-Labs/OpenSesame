# Report store access rules

`RelayStorage.lean` models who may use the report store in
[`supabase.sql`](../../../ops/vercel/telemetry/supabase.sql), what it accepts
and when a session stops being readable (TEL-S1 in the
[register](../../../docs/security/formal-auth-verification.md)). `main` prints
the model's answer for every case below, and `replay.mjs` runs each one against
the shipped SQL in PostgreSQL (PGlite), as the database role the case names.

| Rule | Lean theorems | Cases replayed |
|---|---|---|
| Only `anon` with the write credential writes; only `anon` with the read credential lists or reads | `write_needs_write_credential`, `reads_need_read_credential` | 24: two roles × read, write, unknown or no token × three functions |
| Limits per address and in total, and no overwriting | `stored_within_rate`, `duplicate_never_stored`, `new_session_within_limits`, `session_cap_holds` | 1,260: each limit on both sides of its edge × missing, live or expired session × report or replay × new or repeated sequence number; the stored row is compared too |
| A session is unreadable from 30 minutes after its first event, and later events do not extend it | `expired_never_listed`, `expired_never_read`, `later_event_never_extends`, `restart_drops_old_events` | 48 list cases and 8 write-then-read cases, one second either side of each edge |

Run `npm run verify:relay-storage-formal` (Lean 4.24.0). It checks the ten
obligations in `required-theorems.lean`, audits axioms (only `propext` and
`Quot.sound`), replays all 1,340 cases, checks that no client role can use the
`relay` schema, and compares the source below with its reviewed blob.
`bash spec/formal/relay-storage/verify.sh --negative-controls` removes 16 guards
one at a time and requires the replay to notice each.

## Limits

This proves the model and checks the SQL on every listed case. It does not prove
the SQL for all inputs. Not covered:

- the deployed database: whether this SQL is what is installed, which
  credentials it holds, and Supabase's own roles, gateway and backups;
- simultaneous writes: PGlite has one connection, so the advisory lock that
  makes the total cap hold under concurrency is not exercised;
- the scheduled purge, the bucket names the intake computes, encryption of
  payloads, and the Upstash store.

## Reviewed sources

- `ops/vercel/telemetry/supabase.sql`: `d346efe284bf850a85446ba7167798538fb33c43`
