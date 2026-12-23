/**
 * Vercel Connect's browser client carries no token verifier.
 *
 * Up to @vercel/oidc 4 its browser entry pulled in a CommonJS copy of JOSE that
 * needed a build plugin to bundle. Verification now ships separately, and only
 * Connect's server entries use it. The app never verifies a Vercel token in the
 * browser, so a verifier back in this graph is a packaging change to review.
 */
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { expect, it } from "vitest";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const connect = createRequire(
  new URL("../../../packages/app-core/package.json", import.meta.url),
).resolve("@vercel/connect");

it("bundles the Connect browser client without a token verifier", async () => {
  const modules = new Set();
  const warnings = [];
  await build({
    configFile: false,
    root,
    logLevel: "silent",
    plugins: [
      {
        name: "collect-connect-modules",
        generateBundle() {
          for (const id of this.getModuleIds()) modules.add(id);
        },
      },
    ],
    build: {
      write: false,
      minify: false,
      target: ["es2022", "chrome100", "firefox100", "safari15"],
      lib: { entry: connect, name: "connect", formats: ["iife"] },
      rolldownOptions: { onwarn: (warning) => warnings.push(warning.message) },
    },
  });
  const ids = [...modules];
  expect(ids.some((id) => id.endsWith("/oidc/dist/index-browser.js"))).toBe(
    true,
  );
  expect(
    ids.filter((id) =>
      /\/node_modules\/(jose|@vercel\/oidc-verify)\//.test(id),
    ),
  ).toEqual([]);
  expect(warnings).toEqual([]);
}, 60_000);
