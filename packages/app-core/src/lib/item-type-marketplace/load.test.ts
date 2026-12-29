import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { itemManifest } from "../item-kinds.test-support.js";
import { MarketplaceError, loadMarketplace, marketplaceFetch } from "./load.js";
import { parseMarketplaceSource } from "./source.js";

const VEHICLE = itemManifest({
  id: "vehicle-test",
  publisher: "https://example.org",
  title: "Vehicle",
  extension: ".vtest",
  summary: "A car for the loader test.",
  section: "car",
  fields: [
    { id: "make", type: "string", label: "Make" },
    { id: "vin", type: "concealed", label: "VIN" },
  ],
  native: { secret: "vin", trailer: [{ key: "make", field: "make" }] },
  subtitle: ["make"],
});

const digest = (text: string) =>
  bytesToHex(sha256(new TextEncoder().encode(text)));

type Entry = { path: string; sha256?: string };
function index(itemTypes: Entry[]) {
  return JSON.stringify({
    apiVersion: "opensesame.dev/v1alpha1",
    kind: "Marketplace",
    metadata: { name: "Example", description: "Types for testing" },
    spec: { itemTypes },
  });
}

const original = marketplaceFetch.fetch;
afterEach(() => {
  marketplaceFetch.fetch = original;
});

function serve(...responses: [string, string][]) {
  const files = new Map(responses);
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  marketplaceFetch.fetch = vi.fn(async (input, init) => {
    const url = String(input);
    calls.push({ url, init });
    const body = files.get(url);
    return body === undefined
      ? new Response("missing", { status: 404 })
      : new Response(body, { status: 200 });
  });
  return calls;
}

const BASE = "https://raw.githubusercontent.com/octo/types/HEAD";
const INDEX = `${BASE}/.opensesame/marketplace.json`;
function serveItem(entry: Entry, text: string) {
  return serve([INDEX, index([entry])], [`${BASE}/${entry.path}`, text]);
}

const source = () => {
  const parsed = parseMarketplaceSource("octo/types");
  if (!parsed) throw new Error("unparsed");
  return parsed;
};

describe("loadMarketplace", () => {
  it("reads the index and every definition, anonymously and without redirects", async () => {
    const calls = serveItem(
      { path: "types/vehicle.json", sha256: digest(VEHICLE) },
      VEHICLE,
    );
    const listing = await loadMarketplace(source());
    expect(listing.name).toBe("Example");
    expect(listing.offers).toHaveLength(1);
    const [offer] = listing.offers;
    expect(offer?.ok && offer.definition.metadata.id).toBe("vehicle-test");
    for (const call of calls) {
      expect(call.init?.credentials).toBe("omit");
      expect(call.init?.redirect).toBe("error");
      expect(call.init?.referrerPolicy).toBe("no-referrer");
    }
  });

  const withBom = `\uFEFF${VEHICLE}`;
  it.each([
    [
      "refuses a definition whose bytes do not match its pin",
      { path: "types/vehicle.json", sha256: "0".repeat(64) },
      VEHICLE,
      /SHA-256/,
    ],
    [
      "pins the exact bytes served, byte-order mark included",
      { path: "bom.json", sha256: digest(withBom) },
      withBom,
      /byte-order mark/,
    ],
    [
      "stops reading a body past its cap",
      { path: "big.json" },
      " ".repeat(70_000),
      /exceeds/,
    ],
  ] as const)("%s", async (_, entry, body, problem) => {
    serveItem(entry, body);
    const [offer] = (await loadMarketplace(source())).offers;
    expect(offer).toMatchObject({
      ok: false,
      problem: expect.stringMatching(problem),
    });
  });

  it("keeps a definition the parser refuses as an offer that cannot install", async () => {
    const withHandler = VEHICLE.replace(
      '"cxf"',
      '"handler":"certificate","cxf"',
    );
    serve(
      [INDEX, index([{ path: "bad.json" }, { path: "gone.json" }])],
      [`${BASE}/bad.json`, withHandler],
    );
    const offers = (await loadMarketplace(source())).offers;
    expect(offers.map((offer) => offer.ok)).toEqual([false, false]);
  });

  it("names a repository with no index", async () => {
    serve();
    await expect(loadMarketplace(source())).rejects.toMatchObject({
      failure: "missing",
    });
  });

  it("refuses a malformed index", async () => {
    serve([INDEX, "{}"]);
    await expect(loadMarketplace(source())).rejects.toBeInstanceOf(
      MarketplaceError,
    );
  });

  it("asks Bitbucket for its main branch before reading files", async () => {
    const bitbucket = parseMarketplaceSource("bitbucket:ws/types");
    if (!bitbucket) throw new Error("unparsed");
    const repository = "https://api.bitbucket.org/2.0/repositories/ws/types";
    serve(
      [repository, JSON.stringify({ mainbranch: { name: "trunk" } })],
      [`${repository}/src/trunk/.opensesame/marketplace.json`, index([])],
    );
    expect((await loadMarketplace(bitbucket)).offers).toEqual([]);
  });
});
