import { describe, expect, it } from "vitest";
import { bumpShellRevision, compactEntries } from "./sw-revision.mjs";

describe("compactEntries", () => {
  it("keeps every file, and the revision of a file whose name has no hash", () => {
    const shell = { revision: "abc123", url: "index.html" };
    const list = [
      shell,
      { revision: null, url: "assets/app-AbCd1234.js" },
      { revision: null, url: "assets/app-EfGh5678.css" },
    ];
    const source = `f({manifest:n(${JSON.stringify(list)})});`;
    expect(compactEntries(source)).toBe(
      `f({manifest:n(${JSON.stringify([shell, "assets/app-AbCd1234.js", "assets/app-EfGh5678.css"])})});`,
    );
  });
});

describe("bumpShellRevision", () => {
  it("changes only the index.html revision, url first or revision first", () => {
    for (const entry of [
      '{"revision":"abc123","url":"index.html"}',
      '{"url":"index.html","revision":"abc123"}',
    ]) {
      const source = `self.__WB_MANIFEST=[${entry},{"revision":"abc123","url":"assets/app.js"}]`;
      const bumped = bumpShellRevision(source);
      expect(bumped.from).toBe("abc123");
      expect(bumped.to).not.toBe("abc123");
      expect(bumped.to).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
      expect(bumped.source).toContain(`"revision":"${bumped.to}"`);
      expect(bumped.source).toContain(
        '{"revision":"abc123","url":"assets/app.js"}',
      );
      expect(bumped.source).not.toContain(
        '"revision":"abc123","url":"index.html"',
      );
      expect(bumped.source).not.toContain(
        '"url":"index.html","revision":"abc123"',
      );
    }
  });

  it("skips a function that mentions index.html and edits the shell entry", () => {
    const source = `function C(t){return "index.html"===t.html}self.__WB_MANIFEST=[{"revision":"abc123","url":"index.html"},{"revision":"abc123","url":"assets/app.js"}]`;
    const bumped = bumpShellRevision(source);
    expect(bumped.from).toBe("abc123");
    expect(bumped.source).toContain(
      `"revision":"${bumped.to}","url":"index.html"`,
    );
    expect(bumped.source).toContain('return "index.html"===t.html');
    expect(bumped.source).toContain(
      '{"revision":"abc123","url":"assets/app.js"}',
    );
  });
});
