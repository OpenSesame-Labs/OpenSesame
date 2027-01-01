import type { BoundaryValue } from "@opensesame/os-domain";
import { type ApiClientOptions, createApiClient } from "./index.js";

export function json(body: BoundaryValue, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

export function jsonClient(
  handler: (url: string, init?: RequestInit) => Response,
  options?: Partial<Pick<ApiClientOptions, "accessToken" | "baseUrl" | "dpop">>,
) {
  const calls: { url: string; method: string; body: string }[] = [];
  const client = createApiClient({
    baseUrl: "https://host.test:8787",
    ...options,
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
  return { calls, client };
}
