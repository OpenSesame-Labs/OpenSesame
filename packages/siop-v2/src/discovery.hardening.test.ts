import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type FetchSiopMetadataInput,
  MAX_SIOP_METADATA_BYTES,
  type MetadataFetch,
  type MetadataResponse,
  buildPagesSiopMetadata,
  fetchSiopMetadata,
  parseSiopMetadata,
  serializePagesSiopMetadata,
} from "./discovery.js";
import { isSiopV2Error } from "./errors.js";

const PAGES = {
  origin: "https://opensesame-labs.github.io",
  basePath: "/OpenSesame/",
} as const;
const ISSUER = "https://opensesame-labs.github.io/OpenSesame/identity/siop";
const GOOD = serializePagesSiopMetadata(PAGES);

async function codeOf<T>(run: () => Promise<T>): Promise<string> {
  try {
    await run();
  } catch (error) {
    if (error instanceof Error && isSiopV2Error(error)) return error.code;
    throw error;
  }
  return "no-refusal";
}

/** A response whose body arrives as the given chunks, counting what was pulled. */
function streamed(chunks: Uint8Array[], contentLength?: string) {
  const pulled = { chunks: 0, cancelled: false };
  const response: MetadataResponse = {
    ok: true,
    status: 200,
    headers: {
      get: (name) =>
        name.toLowerCase() === "content-type"
          ? "application/json"
          : name.toLowerCase() === "content-length"
            ? (contentLength ?? null)
            : null,
    },
    body: {
      getReader: () => {
        let at = 0;
        return {
          read: async () => {
            const value = chunks[at];
            at += 1;
            if (value === undefined) return { done: true };
            pulled.chunks += 1;
            return { done: false, value };
          },
          cancel: async () => {
            pulled.cancelled = true;
          },
        };
      },
    },
    text: async () => {
      throw new Error("the body must be read as it arrives, not whole");
    },
  };
  return { response, pulled };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the body is bounded by bytes, not characters", () => {
  it("cuts a streamed body off at the cap without reading the rest", async () => {
    const chunk = new Uint8Array(MAX_SIOP_METADATA_BYTES / 2 + 1).fill(0x61);
    const { response, pulled } = streamed([chunk, chunk, chunk, chunk]);
    const fetch: MetadataFetch = async () => response;
    expect(
      await codeOf(() => fetchSiopMetadata({ fetch, expectedIssuer: ISSUER })),
    ).toBe("limit_exceeded");
    expect(pulled.cancelled).toBe(true);
    expect(pulled.chunks).toBeLessThan(4);
  });

  it("refuses on a declared content-length before reading anything", async () => {
    const { response, pulled } = streamed(
      [new TextEncoder().encode(GOOD)],
      String(MAX_SIOP_METADATA_BYTES + 1),
    );
    const fetch: MetadataFetch = async () => response;
    expect(
      await codeOf(() => fetchSiopMetadata({ fetch, expectedIssuer: ISSUER })),
    ).toBe("limit_exceeded");
    expect(pulled.chunks).toBe(0);
  });

  it("refuses a non-streaming body instead of buffering it", async () => {
    const whole: MetadataFetch = async () => ({
      ok: true,
      status: 200,
      headers: { get: () => "application/json" },
      text: async () => GOOD,
    });
    expect(
      await codeOf(() =>
        fetchSiopMetadata({ fetch: whole, expectedIssuer: ISSUER }),
      ),
    ).toBe("limit_exceeded");
  });

  it("counts bytes: multi-byte text under the character cap is still over it", async () => {
    // 3 bytes per character: well under the cap in characters, over in bytes.
    const body = `{"pad":"${"€".repeat(MAX_SIOP_METADATA_BYTES / 2)}"}`;
    expect(body.length).toBeLessThan(MAX_SIOP_METADATA_BYTES);
    const { response } = streamed([new TextEncoder().encode(body)]);
    expect(
      await codeOf(() =>
        fetchSiopMetadata({
          fetch: async () => response,
          expectedIssuer: ISSUER,
        }),
      ),
    ).toBe("limit_exceeded");
  });

  it("reads a document that arrives in pieces", async () => {
    const bytes = new TextEncoder().encode(GOOD);
    const { response } = streamed([
      bytes.slice(0, 100),
      bytes.slice(100, 400),
      bytes.slice(400),
    ]);
    await expect(
      fetchSiopMetadata({
        fetch: async () => response,
        expectedIssuer: ISSUER,
      }),
    ).resolves.toMatchObject({ issuer: ISSUER });
  });
});

describe("the timeout is an AbortController, not AbortSignal.timeout", () => {
  it("aborts a request that never answers, and never calls AbortSignal.timeout", async () => {
    const spy = vi.spyOn(AbortSignal, "timeout");
    const fetch: MetadataFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
      });
    expect(
      await codeOf(() =>
        fetchSiopMetadata({ fetch, expectedIssuer: ISSUER, timeoutMs: 20 }),
      ),
    ).toBe("malformed_metadata");
    expect(spy).not.toHaveBeenCalled();
  });

  it("clears its timer once the document is in", async () => {
    vi.useFakeTimers();
    const fetch: MetadataFetch = async () =>
      streamed([new TextEncoder().encode(GOOD)]).response;
    await fetchSiopMetadata({ fetch, expectedIssuer: ISSUER });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("the authorization endpoint is a bare address", () => {
  const withEndpoint = (authorization_endpoint: string) => ({
    ...buildPagesSiopMetadata(PAGES),
    authorization_endpoint,
  });

  it("refuses an endpoint that carries a query", () => {
    for (const endpoint of [`${ISSUER}?prompt=none`, `${ISSUER}?`]) {
      expect(() =>
        parseSiopMetadata(
          JSON.parse(JSON.stringify(withEndpoint(endpoint))),
          ISSUER,
        ),
      ).toThrow();
    }
  });

  it("still accepts the bare endpoint", () => {
    expect(
      parseSiopMetadata(
        JSON.parse(JSON.stringify(withEndpoint(ISSUER))),
        ISSUER,
      ),
    ).toEqual({ issuer: ISSUER, authorizationEndpoint: ISSUER });
  });
});

describe("loopback http is an opt-in for the parser too", () => {
  const LOCAL = "http://localhost:5180/OpenSesame/identity/siop";
  const doc = JSON.parse(
    serializePagesSiopMetadata({
      origin: "http://localhost:5180",
      basePath: "/OpenSesame/",
    }),
  );

  it("refuses a loopback-http issuer by default and accepts it on request", () => {
    expect(() => parseSiopMetadata(doc, LOCAL)).toThrow();
    expect(parseSiopMetadata(doc, LOCAL, { allowLoopbackHttp: true })).toEqual({
      issuer: LOCAL,
      authorizationEndpoint: LOCAL,
    });
  });
});

function answer(
  body: string,
  {
    ok = true,
    status = 200,
    type = "application/json",
  }: { ok?: boolean; status?: number; type?: string | null } = {},
): MetadataResponse {
  const { response } = streamed([new TextEncoder().encode(body)]);
  return {
    ...response,
    ok,
    status,
    headers: {
      get: (name) => (name.toLowerCase() === "content-type" ? type : null),
    },
    text: async () => body,
  };
}

describe("fetchSiopMetadata", () => {
  function load(options: Partial<FetchSiopMetadataInput>) {
    return fetchSiopMetadata({
      fetch: async () => answer(GOOD),
      expectedIssuer: ISSUER,
      ...options,
    });
  }
  async function refusal(
    options: Partial<FetchSiopMetadataInput>,
    code = "malformed_metadata",
  ) {
    expect(await codeOf(() => load(options))).toBe(code);
  }
  it("fetches the derived URL without redirects and accepts the document", async () => {
    const seen: Array<{ url: string; redirect: string; accept: string }> = [];
    const fetch: MetadataFetch = async (url, init) => {
      seen.push({ url, redirect: init.redirect, accept: init.headers.accept });
      return answer(GOOD);
    };
    await expect(
      fetchSiopMetadata({ fetch, expectedIssuer: ISSUER }),
    ).resolves.toEqual({ issuer: ISSUER, authorizationEndpoint: ISSUER });
    expect(seen).toEqual([
      {
        url: "https://opensesame-labs.github.io/OpenSesame/siop-metadata.json",
        redirect: "error",
        accept: "application/json",
      },
    ]);
  });

  it("ties an explicit metadata URL to the issuer's origin", async () => {
    const seen: string[] = [];
    const fetch: MetadataFetch = async (url) => {
      seen.push(url);
      return answer(GOOD);
    };
    await expect(
      fetchSiopMetadata({
        fetch,
        expectedIssuer: ISSUER,
        metadataUrl: `${PAGES.origin}/OpenSesame/siop-metadata.json`,
      }),
    ).resolves.toMatchObject({ issuer: ISSUER });

    // A foreign publisher must be rejected before fetching.
    await refusal({
      fetch,
      metadataUrl: "https://evil.example/siop-metadata.json",
    });
    expect(seen).toHaveLength(1);
  });
  it("reads a mirror only when told to, and still pins the issuer", async () => {
    const mirror = {
      metadataUrl: "https://mirror.example/siop-metadata.json",
      allowMirror: true,
    };
    await expect(load(mirror)).resolves.toMatchObject({ issuer: ISSUER });
    await refusal(
      { ...mirror, expectedIssuer: "https://other.example/identity/siop" },
      "issuer_mismatch",
    );
  });
  it("refuses plain http unless loopback http is opted into, and then only to loopback", async () => {
    const local = {
      metadataUrl: "http://127.0.0.1:4173/siop-metadata.json",
      allowMirror: true,
    };
    await refusal(local, "issuer_mismatch");
    const optedIn = { ...local, allowLoopbackHttp: true };
    await expect(load(optedIn)).resolves.toMatchObject({ issuer: ISSUER });
    await refusal(
      { ...optedIn, metadataUrl: "http://rp.example.com/siop-metadata.json" },
      "issuer_mismatch",
    );
  });
  it("treats a failed request, a bad status and a redirect as refusals", async () => {
    await refusal({
      fetch: async () => {
        throw new TypeError("redirect mode is set to error");
      },
    });
    await refusal({
      fetch: async () => answer("not found", { ok: false, status: 404 }),
    });
  });
  it("refuses the single-page-app fallback a missing file turns into", async () => {
    await refusal({
      fetch: async () =>
        answer("<!doctype html><html></html>", { type: "text/html" }),
    });
    await refusal({ fetch: async () => answer(GOOD, { type: null }) });
  });
  it("refuses an oversized body and a body that is not JSON", async () => {
    const huge: MetadataFetch = async () =>
      answer(`{"pad":"${"x".repeat(MAX_SIOP_METADATA_BYTES)}"}`);
    await refusal({ fetch: huge }, "limit_exceeded");
    await refusal({ fetch: async () => answer("{not json") });
  });
});
