import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  hasPinnedSharp,
  pinnedSharpVersion,
} from "./cd-pwa-proof-sharp-install.mjs";

test("pinnedSharpVersion matches root package.json override pin", () => {
  const { overrides } = JSON.parse(
    readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
  );
  assert.match(overrides.sharp, /^\d+\.\d+\.\d+$/u);
  assert.equal(pinnedSharpVersion(), overrides.sharp);
});

test("cd-pwa-proof-sharp-install uses legacy-peer-deps for isolated sharp link", () => {
  const source = readFileSync(
    new URL("./cd-pwa-proof-sharp-install.mjs", import.meta.url),
    "utf8",
  );
  assert.match(source, /--legacy-peer-deps/u);
  assert.match(source, /--prefer-offline/u);
});

test("only a loadable exact sharp pin avoids installation", () => {
  const version = pinnedSharpVersion();
  assert.equal(
    hasPinnedSharp(version, () => ({ versions: { sharp: version } })),
    true,
  );
  assert.equal(
    hasPinnedSharp(version, () => ({ versions: { sharp: "0.0.0" } })),
    false,
  );
  assert.equal(
    hasPinnedSharp(version, () => {
      throw new Error("missing binding");
    }),
    false,
  );
});
