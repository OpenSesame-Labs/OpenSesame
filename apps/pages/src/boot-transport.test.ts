import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { publicRelayBuildDefault } from "./lib/live/public-relay-default.js";

describe("nothing at boot", () => {
  it("the shell's boot path never imports the transport client", () => {
    for (const file of ["main.tsx", "App.tsx", "components/AppShell.tsx"]) {
      expect(
        readFileSync(join(import.meta.dirname, file), "utf8"),
        file,
      ).not.toMatch(/transport-(status|rows|agent-surface)/);
    }
  });
});

describe("shipped os-runtime-config.json", () => {
  it("is an empty object so the boot fetch is a 200", () => {
    const shipped = join(
      import.meta.dirname,
      "../public/os-runtime-config.json",
    );
    expect(JSON.parse(readFileSync(shipped, "utf8"))).toEqual({});
  });
});

describe("publicRelayBuildDefault", () => {
  it("is empty when the build did not stamp a relay URL", () => {
    expect(publicRelayBuildDefault().relayApiOrigin).toBe("");
  });
});

describe("core boot graph", () => {
  it("does not static-import the tutorial presenter on the boot graph", () => {
    const src = readFileSync(
      join(import.meta.dirname, "bootstrap/boot.ts"),
      "utf8",
    );
    expect(src).not.toMatch(/^import[^;]*tutorial-queue-present/m);
    expect(src).toMatch(
      /import\s*\(\s*["']@opensesame\/app-core\/lib\/tutorial-queue-present\.js["']\s*\)/,
    );
  });
});
