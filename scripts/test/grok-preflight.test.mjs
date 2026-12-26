/**
 * Thin entry point for the grok preflight suite. The tests live in
 * grok-preflight-*.test.mjs next to the shared grok-preflight-fixtures.mjs so
 * every file stays under the 400-line budget (ADR 0093). Importing a module
 * registers the tests it declares, so running this file still runs all 75.
 */
import "./grok-preflight-sync.test.mjs";
import "./grok-preflight-write-back.test.mjs";
import "./grok-preflight-headless-signal.test.mjs";
import "./grok-preflight-resolve-model.test.mjs";
import "./grok-preflight-prepare.test.mjs";
import "./grok-preflight-sidecar.test.mjs";
import "./grok-preflight-persist.test.mjs";
import "./grok-preflight-persist-adopt.test.mjs";
import "./grok-preflight-prepare-writeback.test.mjs";
import "./grok-preflight-finish-exit.test.mjs";
import "./grok-preflight-probe-lock.test.mjs";
import "./grok-preflight-torn-pair.test.mjs";
import "./grok-preflight-store-integrity.test.mjs";
import "./grok-preflight-stdin.test.mjs";
