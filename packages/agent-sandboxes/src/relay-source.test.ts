import vm from "node:vm";
import type { JsonObject } from "@opensesame/os-domain";
import { describe, expect, it } from "vitest";
import { CLOUDFLARE_RELAY_WORKER_SOURCE } from "./cloudflare-relay-worker.js";

interface Answer {
  status: number;
  body: string;
}
type Invoke = (rpc: JsonObject) => Promise<Answer>;
type Upstream = (url: string, init: RequestInit) => Response;

const TOKEN = "relay-token";
const AUTH = `Bearer ${TOKEN}`;

/** Run a deployed relay's source with `upstream` as the network it sees. */
function evaluate(source: string, upstream: Upstream): vm.Context {
  const context = vm.createContext({
    module: { exports: {} },
    fetch: async (url: string, init: RequestInit) => upstream(url, init),
    Headers,
    Response,
    TextDecoder,
    URL,
  });
  vm.runInContext(source, context);
  return context;
}

function cloudflare(upstream: Upstream): Invoke {
  const context = evaluate(
    CLOUDFLARE_RELAY_WORKER_SOURCE.replace(
      "export default",
      "module.exports =",
    ),
    upstream,
  );
  const stored = new Map<string, string>();
  context.env = {
    RELAY_TOKEN: TOKEN,
    RELAY_KV: {
      get: async (key: string) => JSON.parse(stored.get(key) ?? "null"),
      put: async (key: string, value: string) => void stored.set(key, value),
    },
  };
  return async (rpc) => {
    context.request = new Request("https://relay.test/fetch", {
      method: "POST",
      headers: { authorization: AUTH },
      body: JSON.stringify(rpc),
    });
    const response: Response = await vm.runInContext(
      "module.exports.fetch(request, env)",
      context,
    );
    return { status: response.status, body: await response.text() };
  };
}

const SITE = "https://rp.test";
const OTHER = "https://sso.test";
const post = {
  sessionId: "s",
  url: `${SITE}/account/reset`,
  method: "POST",
  body: "password=secret",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  allowedOrigins: [SITE, OTHER, "http://rp.test"],
};
const get = { ...post, method: "GET", body: undefined };

const redirect = (status: number, location: string) =>
  new Response(null, { status, headers: { location } });

const RELAYS: [string, (upstream: Upstream) => Invoke][] = [
  ["Cloudflare", cloudflare],
];

describe.each(RELAYS)("the deployed %s relay", (_name, relay) => {
  it.each([301, 302, 303])(
    "sends a posted password once when the site answers %i",
    async (status) => {
      const seen: string[] = [];
      const invoke = relay((url, init) => {
        seen.push(`${init.method} ${url} ${init.body ?? ""}`);
        return seen.length === 1
          ? redirect(status, "/done")
          : new Response("ok");
      });
      expect((await invoke(post)).status).toBe(200);
      expect(seen).toEqual([
        `POST ${SITE}/account/reset password=secret`,
        `GET ${SITE}/done `,
      ]);
    },
  );

  it.each([
    ["another origin with the body kept", 307, `${OTHER}/take`],
    ["an unencrypted copy of the site", 302, "http://rp.test/take"],
    ["an origin that was not approved", 302, "https://evil.test/take"],
    ["an address that does not parse", 302, "https://"],
  ])("refuses a redirect to %s", async (_case, status, location) => {
    let requests = 0;
    const invoke = relay(() => {
      requests += 1;
      return redirect(status, location);
    });
    expect((await invoke(post)).status).toBe(403);
    expect(requests).toBe(1);
  });

  it("drops the caller's headers when a redirect changes origin", async () => {
    const types: (string | null)[] = [];
    const invoke = relay((_url, init) => {
      types.push(new Headers(init.headers).get("content-type"));
      return types.length === 1
        ? redirect(302, `${OTHER}/login`)
        : new Response("ok");
    });
    await invoke(post);
    expect(types).toEqual([post.headers["content-type"], null]);
  });

  it("keeps each cookie to its path, lifetime and encrypted origin", async () => {
    const sent: string[] = [];
    const invoke = relay((_url, init) => {
      sent.push(new Headers(init.headers).get("cookie") ?? "");
      const headers = new Headers();
      if (sent.length === 1)
        for (const line of [
          "reset=a; Secure; Path=/account",
          "site=b; Path=/",
          "gone=c; Max-Age=0",
          "old=d; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
          "wide=e; Domain=test",
          "__Host-bad=f; Secure; Path=/account",
        ])
          headers.append("set-cookie", line);
      if (sent.length === 2)
        headers.append("set-cookie", "site=; Path=/; Max-Age=0");
      return new Response("ok", { headers });
    });
    await invoke(post);
    await invoke({ ...get, url: `${SITE}/account/next` });
    await invoke({ ...get, url: `${SITE}/accounts` });
    await invoke({ ...get, url: "http://rp.test/account/next" });
    expect(sent).toEqual(["", "reset=a; site=b", "", ""]);
  });

  it("stops reading a reply at the size limit", async () => {
    let chunks = 0;
    const invoke = relay(
      () =>
        new Response(
          new ReadableStream({
            pull(controller) {
              chunks += 1;
              controller.enqueue(new Uint8Array(262_144).fill(120));
              if (chunks === 16) controller.close();
            },
          }),
        ),
    );
    const { body } = await invoke(get);
    expect(body.match(/x{1048576}/u)?.[0]).toHaveLength(1_048_576);
    expect(chunks).toBeLessThan(8);
  });
});
