import { createItem, emptyBody } from "@opensesame/vault-core";
import { describe, expect, it } from "vitest";
import { FIELD_LIMITS, clampTypedPath, isFolderPath } from "./field-limits.js";
import { itemCreatePath, resolveItemPath, writeItem } from "./item-path.js";
import * as paths from "./path-suggest.js";

const makeFolder = (id: string, name: string) => ({
  id,
  name,
  createdAt: "2026-01-01",
});
const folder = makeFolder("work", "Work");
const nested = makeFolder("nested", "Work/test");
const segment = "s".repeat(FIELD_LIMITS.name);
const deep = Array.from({ length: 4 }, () => segment).join("/");

describe("editor item paths", () => {
  it.each([
    ["./test/login", null, "test", "login"],
    ["./test/login", "work", "Work/test", "login"],
    ["test/login", "work", "Work/test", "login"],
    ["/test/login", "work", "test", "login"],
    ["../login", "work", undefined, "login"],
    ["./sub/../login", "work", "Work", "login"],
    ["/login", "work", undefined, "login"],
    ["./测试/🔑", null, "测试", "🔑"],
    ["literal %2F", "work", "Work", "literal %2F"],
  ])("resolves %s from %s", (name, folderId, parent, leaf) => {
    const result = resolveItemPath(name, folderId, [folder, nested]);
    expect(result.name).toBe(leaf);
    expect(result.folder?.name).toBe(parent);
  });
  it.each([
    "../login",
    "/../login",
    "./test/",
    "./test/..",
    "./test/.",
    "./bad\u0000/name",
    "./bad\\path/name",
  ])("refuses malformed path %s", (name) => {
    expect(() => resolveItemPath(name, null, [])).toThrow();
  });
  it("caps a name and a new folder path, and says which", () => {
    const longest = "n".repeat(FIELD_LIMITS.name);
    expect(resolveItemPath(longest, null, []).name).toBe(longest);
    for (const path of [`${longest}n`, `./a/${longest}n`]) {
      expect(() => resolveItemPath(path, null, [])).toThrow(
        `at most ${FIELD_LIMITS.name} characters`,
      );
    }
    expect(() => resolveItemPath(`./${segment}x/login`, null, [])).toThrow(
      "each folder name",
    );
    expect(deep.length).toBeGreaterThan(FIELD_LIMITS.folder);
    expect(() => resolveItemPath(`./${deep}/login`, null, [])).toThrow(
      `${FIELD_LIMITS.folder} characters`,
    );
  });
  it("reuses an existing folder and rejects a deleted selection", () => {
    expect(
      resolveItemPath("./test/login", "work", [folder, nested]).folder,
    ).toBe(nested);
    expect(() => resolveItemPath("login", "missing", [])).toThrow(
      "available folder",
    );
  });
  it("keeps folder context in typed and untyped New links", () => {
    expect(itemCreatePath(undefined, "a/b")).toBe("/vault/new?folder=a%2Fb");
    expect(itemCreatePath("login", "work")).toBe(
      "/vault/new/login?folder=work",
    );
  });
  it("keeps the list filter a New link was pressed on", () => {
    expect(itemCreatePath("note", null, "note")).toBe("/vault/new/note?f=note");
    expect(itemCreatePath(undefined, "work", "favorites")).toBe(
      "/vault/new?folder=work&f=favorites",
    );
    expect(itemCreatePath(undefined, null, null)).toBe("/vault/new");
  });
  it("writes an item and folder without mutating rollback snapshots", () => {
    const body = emptyBody();
    const oldItems = body.items;
    const oldFolders = body.folders;
    const item = { ...createItem("note", "login"), folderId: folder.id };
    writeItem(body, item, folder);
    expect(oldItems).toEqual([]);
    expect(oldFolders).toEqual([]);
    expect(body.items[0]?.folderId).toBe(folder.id);
    expect(body.folders).toEqual([folder]);
    const snapshot = body.items;
    writeItem(body, { ...item, name: "renamed" }, folder);
    expect(snapshot[0]?.name).toBe("login");
    expect(body.items).toHaveLength(1);
  });
  it.each([
    [
      "deduplicates independently staged folders at commit time",
      [folder],
      { ...folder, id: "other" },
      folder.id,
    ],
    [
      "prefers an id match over a same-name folder when deduplicating",
      [makeFolder("a", "X"), makeFolder("b", "Y")],
      makeFolder("b", "X"),
      "b",
    ],
  ] as const)("%s", (_, existing, staged, expected) => {
    const body = emptyBody();
    body.folders = [...existing];
    writeItem(body, { ...createItem("note"), folderId: staged.id }, staged);
    expect(body.items[0]?.folderId).toBe(expected);
    expect(body.folders).toHaveLength(existing.length);
  });
});

describe("field limits", () => {
  it("accepts folder paths a vault can hold and refuses the rest", () => {
    for (const path of ["Work", "Work/Taxes/2026", "测试/🔑"])
      expect(isFolderPath(path), path).toBe(true);
    const invalid = ["", "/Work", "Work/", "Work//Taxes", "Work/./Taxes"];
    const unsafe = ["Work/../Taxes", "Work\\Taxes", "Work\u0000"];
    for (const path of [...invalid, ...unsafe, `${segment}s`, deep])
      expect(isFolderPath(path), JSON.stringify(path)).toBe(false);
  });

  it("holds a typed path's leaf and prefix to their own limits", () => {
    const { name, folder: limit } = FIELD_LIMITS;
    expect(clampTypedPath("plain")).toBe("plain");
    const leaf = "l".repeat(name + 10);
    expect(clampTypedPath(leaf)).toHaveLength(name);
    expect(clampTypedPath(`a/b/${leaf}`)).toBe(`a/b/${"l".repeat(name)}`);
    const prefix = `${"p".repeat(limit + 20)}/`;
    expect(clampTypedPath(`${prefix}leaf`)).toBe(`${"p".repeat(limit)}leaf`);
  });
});

describe("folder suggestions", () => {
  const folders = [
    makeFolder("w", "Work"),
    makeFolder("wt", "Work/Taxes"),
    makeFolder("p", "Personal"),
    makeFolder("a", "Archive/Work"),
  ];
  const suggest = (query: string) => paths.folderSuggestions(folders, query);
  const label = (row: paths.SuggestOption) => row.label;
  const addition = (name: string) => ({
    key: paths.newFolderKey(name),
    label: `${name}/`,
    adding: true,
  });
  it("offers the root first, then every folder by name, with nothing typed", () => {
    expect(suggest("").map(label)).toEqual([
      "./",
      "Archive/Work/",
      "Personal/",
      "Work/",
      "Work/Taxes/",
    ]);
  });

  it("ranks a prefix before a segment before a substring, ties by name", () => {
    const matches = (query: string) =>
      suggest(query)
        .filter((row) => !row.adding)
        .map(label);
    expect(matches("wor")).toEqual(["Work/", "Work/Taxes/", "Archive/Work/"]);
    expect(matches("ax")).toEqual(["Work/Taxes/"]);
  });

  it("puts the row that makes a folder last, so the best match is what Enter takes", () => {
    const rows = suggest("wor");
    expect(rows.at(-1)).toEqual(addition("wor"));
    expect(rows[0]?.adding).toBeUndefined();
  });

  it("reads ./ and / and a trailing slash as the path they name", () => {
    expect(
      ["./Work/", "/Work", "./", ".", "  Work/Taxes/ "].map(paths.folderQuery),
    ).toEqual(["Work", "Work", "", "", "Work/Taxes"]);
  });

  it("offers to make a folder only for a path a folder could have", () => {
    const additions = (query: string) =>
      suggest(query).filter((row) => row.adding);
    expect(additions("Clients")).toEqual([addition("Clients")]);
    for (const query of ["Work", "work", "../up", "a//b"])
      expect(additions(query), query).toEqual([]);
  });

  it("finds the folder a typed path names exactly, case-insensitively", () => {
    expect(paths.exactFolder(folders, "work/taxes")?.key).toBe(
      paths.folderKey("wt"),
    );
    expect(paths.exactFolder(folders, "./")?.key).toBe("root");
    expect(paths.exactFolder(folders, "Wor")).toBeUndefined();
  });

  it("round-trips its keys", () => {
    const { parseFolderKey: parse, folderKey, newFolderKey } = paths;
    expect(parse("root")).toEqual({ kind: "root" });
    expect(parse(folderKey("wt"))).toEqual({ kind: "folder", id: "wt" });
    expect(parse(newFolderKey("a/b"))).toEqual({ kind: "new", path: "a/b" });
    expect(parse("nope")).toBeUndefined();
  });
});

describe("type suggestions", () => {
  const types = [
    { id: "login", extension: ".login", title: "Login" },
    { id: "secret", extension: ".secret", title: "Secret" },
    { id: "safe-deposit", extension: ".safe", title: "Bank locker" },
  ];

  const keys = (query: string) =>
    paths.typeSuggestions(types, query).map((row) => row.key);
  it("lists every type with nothing typed", () => {
    expect(keys("")).toEqual(["login", "secret", "safe-deposit"]);
  });

  it("matches the extension with or without its dot, the id and the title", () => {
    expect(keys(".s")).toEqual(["secret", "safe-deposit"]);
    expect(keys("LOG")).toEqual(["login"]);
    expect(keys("locker")).toEqual(["safe-deposit"]);
    expect(paths.typeSuggestions(types, "zzz")).toEqual([]);
  });

  it("never invents a type: only a listed extension is exact", () => {
    expect(paths.exactType(types, ".login")?.key).toBe("login");
    expect(paths.exactType(types, "SECRET")?.key).toBe("secret");
    expect(paths.exactType(types, ".log")).toBeUndefined();
    expect(paths.exactType(types, ".weird")).toBeUndefined();
  });
});
