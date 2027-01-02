/**
 * Shared fixtures for the `cd-preview-smoke*.test.mjs` files: the test
 * runner, fake registry and Pages responses, and a manual clock.
 */
import assert from "node:assert/strict";
import { test as nodeTest } from "node:test";

// Vitest collects calls named test. test:ci-promotion runs these files with
// node:test, so load vitest only when that runner set VITEST.
export const test = process.env.VITEST
  ? (await import("vitest")).test
  : nodeTest;

export const version = "0.0.0-alpha.4";
export const sha = "b".repeat(40);
export const pagesUrl = "https://opensesame-labs.github.io/OpenSesame/";

export function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => (body.length === undefined ? JSON.stringify(body) : body),
  };
}

export function distTags(alpha = version) {
  return jsonResponse(200, { alpha });
}

export function viewResult(stdout, status = 0) {
  return { status, stdout, stderr: "" };
}

export function versionDoc(seen = version, status = 200) {
  return jsonResponse(status, { version: seen });
}

export function packumentDoc(seen = version) {
  return jsonResponse(200, { versions: { [seen]: { version: seen } } });
}

export function registryReadKind(url) {
  const { pathname } = new URL(String(url));
  if (pathname.endsWith("/dist-tags")) return "dist-tags";
  if (/^\/@opensesame-labs%2f[^/]+$/u.test(pathname)) return "packument";
  if (/^\/@opensesame-labs%2f[^/]+\/[^/]+$/u.test(pathname)) return "version";
  return "other";
}

export function cacheBustOf(url) {
  return new URL(String(url)).searchParams.get("_cd_wait");
}

export function page(
  status = 200,
  body = "<!doctype html><title>OpenSesame</title>",
) {
  return jsonResponse(status, body);
}

export async function noSleep() {
  throw new Error("sleep");
}

export function cliRunner(calls = [], output = `${version}\n`) {
  return async (command, args) => {
    calls.push([command, args]);
    if (command === "npm" && args[0] === "view") throw new Error("view");
    return viewResult(command === "npm" ? "" : output);
  };
}

export function manualClock(checkDelay) {
  const slept = [];
  let time = 0;
  return {
    slept,
    now: () => time,
    sleep: async (ms) => {
      checkDelay?.(ms);
      slept.push(ms);
      time += ms;
    },
  };
}

export const oneShot = {
  SMOKE_REGISTRY_DEADLINE_MS: "0",
  SMOKE_REGISTRY_POLL_MS: "10000",
};

export const oneRetry = {
  SMOKE_REGISTRY_DEADLINE_MS: "10000",
  SMOKE_REGISTRY_POLL_MS: "10000",
};

export function retryClock() {
  return manualClock((ms) => assert.equal(ms, 10_000));
}
