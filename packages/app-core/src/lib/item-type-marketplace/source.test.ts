import { describe, expect, it } from "vitest";
import {
  DEFAULT_MARKETPLACES_FILE,
  MAX_MARKETPLACES,
  encodeMarketplacesFile,
  isDefaultMarketplace,
  parseMarketplacesFile,
  withDefaultMarketplace,
  withMarketplace,
  withoutMarketplace,
} from "./marketplaces-file.js";
import {
  DEFAULT_MARKETPLACE,
  type ForgeSource,
  INDEX_PATH,
  parseMarketplaceSource,
  rawFileUrl,
  sourceLabel,
  sourceReference,
} from "./source.js";

function parse(input: string) {
  const source = parseMarketplaceSource(input);
  if (source === null) throw new Error(`refused: ${input}`);
  return source;
}

const octo = "github:octo/types";
const team = "gitlab:team/types";
const gitlabTree = "https://gitlab.com/team/sub/types/-/tree/main/market";

function repository(
  forge: ForgeSource["forge"],
  host: string,
  repo: string,
  ref: string | null = null,
  root = "",
): ForgeSource {
  return { forge, host, repo, ref, root };
}
const github = repository("github", "github.com", "octo/types");
const gitlab = repository("gitlab", "gitlab.com", "team/types");
const codeberg = repository("gitea", "codeberg.org", "octo/types");

describe("parseMarketplaceSource", () => {
  it("reads ours, the default, as a GitHub repository pinned to main", () => {
    expect(parse(DEFAULT_MARKETPLACE)).toEqual({
      ...github,
      repo: "OpenSesame-Labs/OpenSesame",
      ref: "main",
    });
  });

  it.each([
    ["octo/types", github],
    ["octo/types#v2", { ...github, ref: "v2" }],
    ["https://github.com/octo/types.git", github],
    [
      "https://github.com/octo/types/tree/release/1.x/types",
      { ...github, ref: "release", root: "1.x/types" },
    ],
    ["git@github.com:octo/types.git", github],
    [
      gitlabTree,
      { ...gitlab, repo: "team/sub/types", ref: "main", root: "market" },
    ],
    [team, gitlab],
    ["codeberg:octo/types", codeberg],
    [
      "https://codeberg.org/octo/types/src/branch/dev",
      { ...codeberg, ref: "dev" },
    ],
    [
      "gitea+https://git.example.com:3000/octo/types",
      { ...codeberg, host: "git.example.com:3000" },
    ],
    [
      "forgejo+https://forge.example.org/octo/types#v1",
      { ...codeberg, host: "forge.example.org", ref: "v1" },
    ],
    [
      "bitbucket:ws/types",
      repository("bitbucket", "bitbucket.org", "ws/types"),
    ],
    [
      "https://gitlab.internal.example/ops/types",
      { ...gitlab, host: "gitlab.internal.example", repo: "ops/types" },
    ],
  ] satisfies [string, ForgeSource][])("reads %s", (input, expected) => {
    expect(parse(input)).toEqual(expected);
  });

  it("reads any host that serves the index as a raw file", () => {
    const source = parse(
      `https://git.example.net/cgit/types/plain/${INDEX_PATH}`,
    );
    expect(source).toEqual({
      forge: "raw",
      base: "https://git.example.net/cgit/types/plain/",
    });
  });

  it.each([
    "",
    "octo",
    "octo/types/extra",
    "http://github.com/octo/types",
    "https://user:token@github.com/octo/types",
    "https://git.example.net/octo/types",
    "octo/../types",
    "octo/types#../main",
    "octo/types#",
    "ftp:octo/types",
    "unknown+https://git.example.net/octo/types",
    `https://git.example.net/${INDEX_PATH}?token=1`,
    `https://127.0.0.1/${INDEX_PATH}`,
    `https://[::ffff:7f00:1]/${INDEX_PATH}`,
    "gitlab+https://10.0.0.5/group/repo",
    "gitea+https://169.254.169.254/owner/repo",
    "gitlab+https://[::1]/group/repo",
    "octo/ types",
  ])("refuses %j", (input) => {
    expect(parseMarketplaceSource(input)).toBeNull();
  });
});

describe("hosts and index links", () => {
  it("never reads a self-hosted GitHub or Bitbucket through the public site", () => {
    expect(
      parseMarketplaceSource("github+https://ghe.corp.example/acme/types"),
    ).toBeNull();
    expect(
      parseMarketplaceSource("bitbucket+https://bb.corp.example/ws/types"),
    ).toBeNull();
    expect(
      parseMarketplaceSource(
        `https://ghe.corp.example/acme/types/raw/main/${INDEX_PATH}`,
      ),
    ).toEqual({
      forge: "raw",
      base: "https://ghe.corp.example/acme/types/raw/main/",
    });
  });

  it("reads a forge's link to the index file as that repository", () => {
    expect(parse(`https://github.com/o/r/blob/main/${INDEX_PATH}`)).toEqual(
      repository("github", "github.com", "o/r", "main"),
    );
    expect(
      parse(`https://gitlab.com/g/r/-/blob/dev/sub/${INDEX_PATH}`),
    ).toEqual(repository("gitlab", "gitlab.com", "g/r", "dev", "sub"));
  });

  it("round-trips a ref with a slash beside a directory, and HEAD as no pin", () => {
    const source = parse("https://github.com/o/r/tree/x/sub#release/1.0");
    expect(source).toMatchObject({ ref: "release/1.0", root: "sub" });
    expect(parse(sourceReference(source))).toEqual(source);
    const bitbucket = parse("https://bitbucket.org/ws/r/src/HEAD/sub");
    expect(bitbucket).toMatchObject({ ref: null, root: "sub" });
    expect(parse(sourceReference(bitbucket))).toEqual(bitbucket);
  });
});

describe("sourceReference", () => {
  it.each([
    DEFAULT_MARKETPLACE,
    "octo/types",
    gitlabTree,
    "https://github.com/octo/types/tree/v1/types",
    "https://codeberg.org/octo/types/src/branch/dev/x",
    "https://bitbucket.org/ws/types/src/main/x",
    "gitea+https://git.example.com/octo/types#v1",
    `https://git.example.net/cgit/types/plain/${INDEX_PATH}`,
  ])("round-trips %s", (input) => {
    const source = parse(input);
    expect(parse(sourceReference(source))).toEqual(source);
  });

  it("gives equal spellings one canonical reference", () => {
    const a = sourceReference(parse("https://github.com/octo/types.git"));
    const b = sourceReference(parse("git@github.com:octo/types"));
    expect(a).toBe(octo);
    expect(b).toBe(a);
  });
});

describe("rawFileUrl", () => {
  const file = (input: string, path = "a.json", ref?: string) =>
    rawFileUrl(parse(input), path, ref);

  it("reads GitHub through raw.githubusercontent.com at the pinned ref", () => {
    expect(file(DEFAULT_MARKETPLACE, INDEX_PATH)).toBe(
      "https://raw.githubusercontent.com/OpenSesame-Labs/OpenSesame/main/.opensesame/marketplace.json",
    );
    expect(file("octo/types")).toBe(
      "https://raw.githubusercontent.com/octo/types/HEAD/a.json",
    );
  });

  it("reads GitLab through its files API, groups and path encoded", () => {
    expect(file(gitlabTree, "t/a.json")).toBe(
      "https://gitlab.com/api/v4/projects/team%2Fsub%2Ftypes/repository/files/market%2Ft%2Fa.json/raw?ref=main",
    );
  });

  it("reads Gitea and Forgejo through the raw API, default branch unless pinned", () => {
    expect(file("codeberg:octo/types")).toBe(
      "https://codeberg.org/api/v1/repos/octo/types/raw/a.json",
    );
    expect(file("codeberg:octo/types#v1")).toBe(
      "https://codeberg.org/api/v1/repos/octo/types/raw/a.json?ref=v1",
    );
  });

  it("reads Bitbucket through its src API at a resolved ref", () => {
    expect(file("bitbucket:ws/types", "a.json", "trunk")).toBe(
      "https://api.bitbucket.org/2.0/repositories/ws/types/src/trunk/a.json",
    );
  });

  it("keeps a raw source's files under its own base", () => {
    const source = parse(`https://git.example.net/r/${INDEX_PATH}`);
    expect(rawFileUrl(source, "types/a.json")).toBe(
      "https://git.example.net/r/types/a.json",
    );
    expect(() => rawFileUrl(source, "../outside.json")).toThrow(
      /safe relative/,
    );
  });
});

describe("sourceLabel", () => {
  it("names host, repository, root and pin", () => {
    expect(sourceLabel(parse(DEFAULT_MARKETPLACE))).toBe(
      "github.com/OpenSesame-Labs/OpenSesame@main",
    );
    expect(sourceLabel(parse(`https://git.example.net/r/${INDEX_PATH}`))).toBe(
      "git.example.net/r",
    );
  });
});

describe("marketplaces.json", () => {
  const list = (length: number, prefix: string) =>
    encodeMarketplacesFile(
      Array.from({ length }, (_, at) => `${prefix}octo/t${at}`),
    );

  const parsedList = (...sources: string[]) => ({ ok: true, sources });

  it("reads as ours alone when nobody has written it", () => {
    expect(parseMarketplacesFile(DEFAULT_MARKETPLACES_FILE)).toEqual(
      parsedList(DEFAULT_MARKETPLACE),
    );
    expect(isDefaultMarketplace(DEFAULT_MARKETPLACE)).toBe(true);
  });

  it("canonicalizes what a person wrote by hand", () => {
    const text = '{ "marketplaces": ["https://gitlab.com/team/types.git"] }';
    expect(parseMarketplacesFile(text)).toEqual(parsedList(team));
  });

  it.each([
    ["not JSON", "{"],
    ["another key", '{"marketplaces":[],"token":"x"}'],
    ["a non-list", '{"marketplaces":"octo/types"}'],
    ["an unreadable entry", '{"marketplaces":["http://example.com/x/y"]}'],
    ["a repeat", '{"marketplaces":["octo/types","github:octo/types"]}'],
    ["too many", list(MAX_MARKETPLACES + 1, "")],
  ])("refuses %s", (_name, text) => {
    expect(parseMarketplacesFile(text).ok).toBe(false);
  });

  it("adds, refuses a second spelling, removes, and puts ours back first", () => {
    const added = withMarketplace(DEFAULT_MARKETPLACES_FILE, "octo/types");
    if (!added.ok) throw new Error(added.message);
    expect(added.reference).toBe(octo);
    expect(
      withMarketplace(added.text, "https://github.com/octo/types").ok,
    ).toBe(false);
    expect(withMarketplace(added.text, "not a repo").ok).toBe(false);
    const removed = withoutMarketplace(added.text, DEFAULT_MARKETPLACE);
    if (!removed.ok) throw new Error(removed.message);
    expect(parseMarketplacesFile(removed.text)).toEqual(parsedList(octo));
    const restored = withDefaultMarketplace(removed.text);
    expect(restored.ok && parseMarketplacesFile(restored.text)).toEqual(
      parsedList(DEFAULT_MARKETPLACE, octo),
    );
  });

  it("restores ours only over a file that parses and has room", () => {
    expect(withDefaultMarketplace("{").ok).toBe(false);
    const full = list(MAX_MARKETPLACES, "github:");
    expect(withDefaultMarketplace(full).ok).toBe(false);
  });
});
