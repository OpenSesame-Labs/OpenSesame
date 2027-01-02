import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { renderModule, specPath } from "../scripts/emit-endpoints.mjs";
import { briefOrigin, repoHint } from "./endpoint-display.js";
import { ENDPOINTS_JSON } from "./endpoints.generated.js";
import {
  ENDPOINTS,
  endpointAddress,
  endpointListen,
  variableNames,
} from "./endpoints.js";

const root = join(specPath, "../../..");

describe("endpoints (ADR 0139)", () => {
  it("embeds spec/config/endpoints.json as it is", () => {
    const spec = JSON.parse(readFileSync(specPath, "utf8"));
    expect(JSON.parse(ENDPOINTS_JSON)).toEqual(spec.endpoints);
    expect(renderModule()).toContain(JSON.stringify(ENDPOINTS_JSON));
  });

  it("resolves the variable, then its aliases in order, then the default", () => {
    const host = ENDPOINTS.host;
    const [alias] = host.aliases;
    expect(alias).toBeDefined();
    const byAlias = { [alias ?? ""]: "http://alias" };
    expect(endpointAddress("host", {})).toBe(host.default);
    expect(endpointAddress("host", byAlias)).toBe("http://alias");
    const explicit = { ...byAlias, [host.env]: "http://set" };
    expect(endpointAddress("host", explicit)).toBe("http://set");
    expect(endpointAddress("host", { [host.env]: "  " })).toBe(host.default);
    expect(endpointListen("daemon", {})).toBe(ENDPOINTS.daemon.listen.default);
  });

  it("no source file reads an alias directly", () => {
    const aliases = Object.values(ENDPOINTS)
      .flatMap((e) => [...e.aliases, ...e.listen.aliases])
      .filter((name) => name.startsWith("OPENSESAME_"));
    const pattern = `\\b(${aliases.join("|")})\\b`;
    const files = [
      ".",
      ":!*.md",
      ":!docs",
      ":!spec/config/endpoints.json",
      ":!packages/os-domain/src/endpoints.generated.ts",
    ];
    const scan = spawnSync("git", ["grep", "-nE", pattern, "--", ...files], {
      cwd: root,
      encoding: "utf8",
    });
    if (scan.error) throw scan.error;
    expect(scan.stdout, "use the endpoints module for aliases").toBe("");
    expect(scan.status, scan.stderr).toBe(1); // git grep found no matches
  });

  it("names every endpoint the same way on every surface", () => {
    for (const [id, e] of Object.entries(ENDPOINTS)) {
      const upper = id.toUpperCase();
      expect(e.env).toBe(`OPENSESAME_${upper}_API`);
      // Pages does not stamp Host/Identity/daemon into os-runtime-config
      // (static PWA; Tyler 2026-10-08). No pagesRuntimeKey on those rows.
      expect(e.pagesRuntimeKey).toBeUndefined();
      expect(e.viteKey).toBe(`VITE_${upper}_API`);
      expect(e.setting).toBe(`${id}Api`);
      expect(variableNames(e)[0]).toBe(e.env);
    }
  });
});

function examples(format: (raw: string) => string) {
  return (title: string, cases: Readonly<Record<string, string>>) => {
    it(title, () => {
      for (const [raw, expected] of Object.entries(cases)) {
        expect(format(raw), raw).toBe(expected);
      }
    });
  };
}

const encodedPath = `https://a/${"ÿ".repeat(20)}`;
describe("briefOrigin", () => {
  const show = examples(briefOrigin);
  show("drops the scheme and a trailing slash from an http(s) origin", {
    "http://127.0.0.1:18787/": "127.0.0.1:18787",
    "https://box.tailnet.ts.net/host": "box.tailnet.ts.net/host",
  });
  show("blanks nothing but the empty string", { "": "", "   ": "" });
  show("shows a typo back verbatim rather than reinterpreting it", {
    "not a url": "not a url",
    "  http//missing-colon  ": "http//missing-colon",
  });
  // Fuzz regression: an opaque scheme can expand when URL percent-encodes it.
  const typo = 'w:z:xa)d<+1$8%g,sk$294".4|^@z.6^s>q-v';
  show("refuses to shorten a scheme these settings can never hold", {
    [typo]: typo,
    "file:///etc/passwd": "file:///etc/passwd",
    "wss://sync.example.invalid": "wss://sync.example.invalid",
  });
  it("never grows what it was given", () => {
    const inputs = [
      "http://a",
      "http:0",
      encodedPath,
      'w:"quote"',
      "https://x/ÿ",
      "mailto:someone@example.com",
      "a".repeat(200),
    ];
    for (const raw of inputs)
      expect(briefOrigin(raw).length).toBeLessThanOrEqual(raw.trim().length);
    // Encoding four spaces costs exactly what dropping the scheme saves.
    expect(briefOrigin("https://a/b    c")).toBe("a/b%20%20%20%20c");
  });
});

describe("repoHint", () => {
  const show = examples(repoHint);
  const https = "https://github.com/owner/store.git";
  const scp = "git@github.com:owner/store";
  show("reduces an https remote to owner/repo", {
    [https]: "owner/store",
    "https://gitlab.com/group/sub/store": "group/sub/store",
  });
  show("passes an scp-style remote through, minus the .git", {
    [`${scp}.git`]: scp,
  });
  show("leaves a schemed string with no authority alone", {
    "w:owner/store": "w:owner/store",
  });
  show("trims surrounding whitespace before anything else", {
    [`  ${https}  `]: "owner/store",
    [`\t ${scp} \n`]: scp,
  });
  show("strips .git only as a suffix, never mid-path", {
    "https://github.com/owner/.github": "owner/.github",
    "https://git.example.com/a/b": "a/b",
    "https://github.com/owner/store.github": "owner/store.github",
  });
  show("strips every leading slash, not just the first", {
    "https://host//owner/store": "owner/store",
    "https://host///owner/store": "owner/store",
  });
  it("never grows what it was given, and never leads with a slash", () => {
    for (const raw of [
      "",
      "https://h/a/b.git",
      "w:x",
      "https://h/",
      "/local/repo.git",
      encodedPath,
      "ÿ".repeat(40),
    ]) {
      const hint = repoHint(raw);
      expect(hint.length).toBeLessThanOrEqual(raw.trim().length);
      expect(hint.startsWith("/")).toBe(false);
      expect(hint.endsWith(".git")).toBe(false);
    }
    expect(repoHint("https://a/b     c")).toBe("b%20%20%20%20%20c");
  });
});
