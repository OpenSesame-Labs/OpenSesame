import { describe, expect, it } from "vitest";
import { workerManifest } from "../../pwa-manifest.js";
import {
  manifestFromBoundary,
  releaseIdFromManifest,
  shellEntry,
} from "./release.js";
import { MAIN_CSS, MAIN_JS } from "./test-fixtures.js";
import { workerVariantFromBoundary } from "./variant.js";

const entry = (url: string, revision: string | null = null) => ({
  url,
  revision,
});

const shell = entry("index.html", "0123abcd");
const main = entry(MAIN_JS);

describe("release id", () => {
  it("is the shell's revision when the manifest has one", () => {
    expect(releaseIdFromManifest([main, shell])).toBe("0123abcd");
  });

  it("falls back to a manifest hash without a shell revision", () => {
    const id = releaseIdFromManifest([]);
    // Pinned: a release id is a cache name, so the hash must not drift.
    expect(id).toBe("dev-741638a5");
    expect(id).not.toContain(":");
    expect(releaseIdFromManifest(["index.html"])).toMatch(/^dev-[0-9a-f]{8}$/);
  });

  it("refuses a revision that could break the cache-name grammar", () => {
    expect(releaseIdFromManifest([entry("index.html", "a:b")])).toMatch(
      /^dev-/,
    );
  });

  it("is stable for the same manifest and differs across builds", () => {
    const a = releaseIdFromManifest([entry("assets/a-1.js")]);
    const b = releaseIdFromManifest([entry("assets/a-2.js")]);
    expect(a).toBe(releaseIdFromManifest([entry("assets/a-1.js")]));
    expect(a).not.toBe(b);
  });
});

describe("manifest narrowing", () => {
  it("keeps string and {url, revision} entries, drops the rest", () => {
    expect(
      manifestFromBoundary([
        "index.html",
        entry("a.js", "r"),
        { url: "b.js" },
        { revision: "x" },
        7,
        null,
      ]),
    ).toEqual(["index.html", entry("a.js", "r"), entry("b.js")]);
    expect(manifestFromBoundary(undefined)).toEqual([]);
    expect(manifestFromBoundary({ url: "index.html" })).toEqual([]);
  });

  it("finds the shell in either entry form", () => {
    expect(shellEntry(["index.html"])).toBe("index.html");
    expect(shellEntry([entry("index.html", "r")])).toBe("index.html");
    expect(shellEntry([entry("auth/redirect.html", "r")])).toBe(null);
  });
});

describe("the manifest a built worker carries", () => {
  const files = [shell, main, entry(MAIN_CSS), entry("themes.json", "aaaa")];

  it("names the shell and each script, and still changes with any other file", () => {
    const { manifest } = workerManifest(files);
    expect(manifest.slice(0, 2)).toEqual([files[0], "assets/main-abc.js"]);
    expect(manifest).toHaveLength(3);
    expect(releaseIdFromManifest(manifest)).toBe("0123abcd");
    const edited = files.map((file) =>
      file.url === "themes.json" ? { ...file, revision: "bbbb" } : file,
    );
    expect(workerManifest(edited).manifest[2]).not.toEqual(manifest[2]);
    expect(workerManifest([...files].reverse()).manifest).toContainEqual(
      manifest[2],
    );
  });
});

describe("service-worker variant boundary", () => {
  it("defaults a direct sw.js registration to core-only", () => {
    expect(workerVariantFromBoundary(undefined)).toBe("core-only");
  });

  it("accepts only the push wrapper's explicit marker", () => {
    expect(workerVariantFromBoundary("push")).toBe("push");
    for (const value of ["core-only", "Push", "", null, false, {}])
      expect(() => workerVariantFromBoundary(value)).toThrow(
        "Unknown service-worker variant boundary",
      );
  });
});
