import { describe, expect, it } from "vitest";
import { CsvParseError, parseCsv, parseCsvCells, pick } from "./csv.js";
import { sharedText } from "./formats/shared-text.js";
import * as formats from "./index.js";

function input(fileName: string, text: string): formats.DetectInput {
  return { fileName, text, headers: null, json: null, bytes: null };
}

describe("parseCsvCells", () => {
  const ab = ["a", "b"];
  const numbers = ["1", "2"];
  const multiline = 'name,note\nSite,"line one\nline two"';
  const quoted = 'password\n"He said ""hi"""';
  const bom = "\uFEFFname,url\nSite,https://x.test";
  it.each([
    ["reads plain rows", "a,b\n1,2", ab, numbers],
    ["keeps commas inside quotes", 'a,b\n"one, two",3', ab, ["one, two", "3"]],
    ["handles CRLF line endings", "a,b\r\n1,2\r\n", ab, numbers],
    [
      "keeps empty trailing cells",
      "a,b,c\n1,,",
      ["a", "b", "c"],
      ["1", "", ""],
    ],
    ["does not invent a row from a trailing newline", "a\n1\n", ["a"], ["1"]],
    [
      "treats a quote inside an unquoted cell as literal",
      'a\n12"34',
      ["a"],
      ['12"34'],
    ],
  ] as const)("%s", (_, text, headers, row) => {
    expect(parseCsvCells(text)).toEqual([headers, row]);
  });

  it.each([
    ["keeps newlines inside quotes", multiline, ["Site", "line one\nline two"]],
    ["unescapes doubled quotes", quoted, ['He said "hi"']],
  ] as const)("%s", (_, text, row) => {
    expect(parseCsvCells(text)[1]).toEqual(row);
  });

  it("strips a byte order mark from the first header", () => {
    expect(parseCsvCells(bom)[0]?.[0]).toBe("name");
  });

  it("rejects a file that ends mid-quote", () => {
    expect(() => parseCsvCells('a\n"unterminated')).toThrow(CsvParseError);
  });
});

describe("parseCsv", () => {
  it("lowercases headers and keys rows by them", () => {
    const { headers, rows } = parseCsv("Name,URL\nSite,https://x.test");
    expect(headers).toEqual(["name", "url"]);
    expect(rows[0]).toEqual({ name: "Site", url: "https://x.test" });
  });

  it("skips rows that are entirely blank", () => {
    expect(parseCsv("a,b\n1,2\n,\n3,4").rows).toHaveLength(2);
  });

  it("fills missing trailing columns rather than leaving them undefined", () => {
    // Chrome omits the note column entirely on some rows.
    const { rows } = parseCsv("name,url,note\nSite,https://x.test");
    expect(rows[0]?.note).toBe("");
  });

  it("rejects an empty file", () => {
    expect(() => parseCsv("")).toThrow(CsvParseError);
  });

  it("keeps a __proto__ header as an ordinary key", () => {
    const { rows } = parseCsv("name,password,__proto__\nSite,hunter2,crafted");
    expect(rows[0]).toHaveProperty("__proto__", "crafted");
    expect(pick(rows[0] ?? {}, "__proto__")).toBe("crafted");
  });
});

describe("pick", () => {
  it("returns the first populated column", () => {
    const row = { username: "", email: "a@b.test" };
    expect(pick(row, "username", "email")).toBe("a@b.test");
  });

  it("returns empty when nothing matches", () => {
    expect(pick({ a: "1" }, "b", "c")).toBe("");
  });
});

describe("shared text", () => {
  const name = ".opensesame-share.txt";
  const notes = "Deploy note\n\nAPI_KEY=sk-test";

  it("claims only the internal share filename", () => {
    expect(sharedText.detect(input(name, notes))).toBe(true);
    for (const other of ["notes.txt", "photo.png"]) {
      expect(sharedText.detect(input(other, notes))).toBe(false);
    }
    expect(sharedText.detect(input(name, ""))).toBe(false);
  });

  it("turns the shared text into one reviewed note", () => {
    const result = sharedText.parse(input(name, notes));
    expect(result.items[0]).toMatchObject({
      kind: "note",
      name: "Deploy note",
      notes,
    });
    expect(result.source).toBe("shared-text");
  });
});

describe(".env import", () => {
  it("parses KEY=value, export, quotes, and comments", () => {
    const pairs = formats.parseDotenv(`
# comment
FOO=bar
export BAZ="quoted value"
EMPTY=
QUOTED='single'
WITH_HASH=keep # trailing
MULTILINE="line1\\nline2"
`);
    expect(pairs).toEqual([
      { key: "FOO", value: "bar" },
      { key: "BAZ", value: "quoted value" },
      { key: "EMPTY", value: "" },
      { key: "QUOTED", value: "single" },
      { key: "WITH_HASH", value: "keep" },
      { key: "MULTILINE", value: "line1\nline2" },
    ]);
  });

  it("detects .env files ahead of password-manager formats", () => {
    const file = input(
      ".env",
      "OPENAI_API_KEY=sk-test\nDATABASE_URL=postgres://localhost/db\n",
    );
    expect(formats.detectFormat(file)?.id).toBe("env-file");
    const result = formats.parseImport(file);
    expect(result.source).toBe("env-file");
    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toMatchObject({
      kind: "secret",
      name: "OPENAI_API_KEY",
      value: "sk-test",
    });
    expect(formats.summarise(result.items).secrets).toBe(2);
  });

  it("does not steal a CSV password export", () => {
    const text = "url,username,password\nhttps://example.com,ada,hunter2\n";
    const csv = {
      ...input("passwords.csv", text),
      headers: formats.readHeaderRow(text),
    };
    expect(formats.detectFormat(csv)?.id).not.toBe("env-file");
  });
});
