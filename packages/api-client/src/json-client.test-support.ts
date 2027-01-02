import type { BoundaryValue } from "@opensesame/os-domain";
import { expect } from "vitest";
import { type ApiClientOptions, createApiClient } from "./index.js";

export function json(body: BoundaryValue, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

export function serving(body: BoundaryValue, status = 200) {
  return jsonClient(() => json(body, status));
}

type Route = `${"GET" | "POST" | "PATCH" | "DELETE"} ${string}`;

export function jsonClient(
  handler: (url: string, init?: RequestInit) => Response,
  options?: Partial<Pick<ApiClientOptions, "accessToken" | "baseUrl" | "dpop">>,
) {
  const calls: { url: string; method: string; body: string }[] = [];
  const baseUrl = options?.baseUrl ?? "https://host.test:8787";
  const client = createApiClient({
    ...options,
    baseUrl,
    fetchImpl: async (input, init) => {
      const url = String(input);
      calls.push({
        url,
        method: String(init?.method ?? "GET"),
        body: String(init?.body ?? ""),
      });
      return handler(url, init);
    },
  });
  /** Match the entire ordered request list, including any unexpected calls. */
  function expectRoutes(...routes: Route[]) {
    const base = baseUrl.replace(/\/+$/, "");
    const actual = calls.map(({ method, url }) => `${method} ${url}`);
    expect(actual).toEqual(
      routes.map((route) => route.replace(" ", ` ${base}/api/v1/`)),
    );
  }
  return { calls, client, expectRoutes };
}
