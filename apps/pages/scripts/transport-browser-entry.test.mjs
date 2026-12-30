import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "vitest";
import { isString } from "../../../scripts/lib/json-boundary.mjs";
import {
  agUiBrowserEntry,
  readAgUiBrowserInputs,
  renderAgUiSseClient,
  validateAgUiBrowserSource,
} from "./ag-ui-browser-entry.mjs";
import {
  natsBrowserEntry,
  readNatsBrowserInputs,
  renderNatsBrowserCore,
  validateNatsBrowserSource,
} from "./nats-browser-entry.mjs";

function checkPin(read, validate, path) {
  const changed = `${read().sources[path].source}\n`;
  assert.throws(() => validate(path, changed), /pin mismatch/);
  assert.doesNotThrow(() => read());
}

// The importer belongs to this checkout even when dependencies are symlinked.
function ownedEntry(plugin, name, owner, id) {
  plugin.buildStart();
  const importer = resolve(import.meta.dirname, owner);
  assert.equal(plugin.resolveId(name, importer), id);
  assert.equal(plugin.resolveId(name, "/fixture/other.ts"), null);
  return plugin.load(id);
}

test("the selective entry exports the exact upstream carrier functions", async () => {
  const input = readNatsBrowserInputs();
  const official = await import("@nats-io/nats-core");
  const leaf = input.sources["lib/esm/ws_transport.js"].path;
  const websocket = await import(pathToFileURL(leaf).href);
  assert.equal(websocket.wsconnect, official.wsconnect);
  const source = renderNatsBrowserCore(input);
  assert.match(source, /export \{ wsconnect \}/);
  assert.doesNotMatch(source, /internal_mod|\/mod\.js/);
});

test("every reviewed upstream input is content pinned", () => {
  checkPin(readNatsBrowserInputs, validateNatsBrowserSource, "lib/esm/mod.js");
});

test("the build plugin rewires only the owned carrier import", () => {
  const entry = ownedEntry(
    natsBrowserEntry(),
    "@nats-io/nats-core",
    "../src/modules/sharing.live/carriers/nats.ts",
    "\0opensesame-nats-core-browser",
  );
  assert.match(entry, /wsconnect/);
});

test("the boundary exposes only source-mapped official SSE transport leaves", () => {
  const input = readAgUiBrowserInputs();
  const source = renderAgUiSseClient();
  assert.match(source, /parseSSEStream/);
  assert.match(source, /runHttpRequest/);
  assert.doesNotMatch(source, /transformHttpEventStream|parseProtoStream/);
  assert.match(input.officialSources.http, /export const runHttpRequest/);
  assert.match(input.officialSources.sse, /export const parseSSEStream/);
});

test("every reviewed upstream AG-UI input is content pinned", () => {
  checkPin(
    readAgUiBrowserInputs,
    validateAgUiBrowserSource,
    "dist/index.mjs.map",
  );
});

test("the build plugin rewires only the owned transport", () => {
  const plugin = agUiBrowserEntry();
  const virtualId = "\0opensesame-ag-ui-sse-client";
  const entry = ownedEntry(
    plugin,
    "@ag-ui/client",
    "../../../packages/app-core/src/tutorial/agents/ag-ui/transport.ts",
    virtualId,
  );
  assert.match(entry, /parseSSEStream/);
  for (const id of entry.matchAll(/from "([^"]+)"/g)) {
    const sourceId = JSON.parse(`"${id[1]}"`);
    assert.equal(plugin.resolveId(sourceId, virtualId), sourceId);
    assert.equal(isString(plugin.load(sourceId)), true);
  }
});
