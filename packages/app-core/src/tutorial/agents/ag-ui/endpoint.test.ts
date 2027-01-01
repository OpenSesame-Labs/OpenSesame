/** @vitest-environment jsdom */
/** @vitest-environment-options { "url": "https://support.example.com/app/" } */
// The support proxy requires same-origin HTTPS, even on an HTTP deployment.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type AgUiEndpointConfig,
  agUiEndpointSeams,
  applyAgUiEndpoint,
  currentAgUiEndpoint,
  loadAgUiEndpoint,
  readAgUiEndpoint,
  readAgUiEndpointUrl,
  resetAgUiEndpointForTest,
} from "./endpoint.js";

declare const jsdom: {
  reconfigure(options: { url: string }): void;
  window: Window;
};

const proxy = "https://support.example.com/agui";
const REAL_FETCH = agUiEndpointSeams.fetchAgUiConfig;

afterEach(() => {
  agUiEndpointSeams.fetchAgUiConfig = REAL_FETCH;
  resetAgUiEndpointForTest();
});

function refuses(title: string, ...urls: string[]) {
  it(title, () => {
    for (const url of urls) expect(readAgUiEndpointUrl(url), url).toBeNull();
  });
}

describe("readAgUiEndpointUrl on an http page", () => {
  beforeEach(() => {
    const url = jsdom.window.location.href;
    jsdom.reconfigure({ url: "http://pages.internal.example/app/" });
    return () => jsdom.reconfigure({ url });
  });
  refuses(
    "refuses even same-origin cleartext endpoints",
    "http://pages.internal.example/agui",
  );
  refuses(
    "still refuses http on any other origin",
    "http://evil.example/agui",
    "http://pages.internal.example.evil/agui",
    "http://pages.internal.example:9999/agui",
  );
});

describe("readAgUiEndpointUrl", () => {
  it("accepts only the same-origin HTTPS proxy", () => {
    expect(readAgUiEndpointUrl("https://foreign.example/agui")).toBeNull();
    expect(readAgUiEndpointUrl(proxy)?.url).toBe(proxy);
  });

  refuses(
    "refuses cleartext loopback endpoints",
    "http://localhost:8123/agui",
    "http://127.0.0.1:8123",
  );
  refuses(
    "refuses cleartext to a third party",
    "http://evil.example",
    "http://evil.example:8080/agui",
  );
  refuses(
    "refuses schemes that are not transports",
    "javascript:alert(1)",
    "javascript:fetch('/')",
    "file:///etc/passwd",
    "data:text/plain,hi",
    "ws://evil.example",
  );
  refuses(
    "refuses a scheme-relative reference rather than inheriting our origin",
    "//evil.example",
    "//evil.example/agui",
  );
  refuses(
    "refuses embedded credentials, a query and a fragment",
    "https://user:pass@support.example.com",
    "https://support.example.com?key=abc",
    "https://support.example.com#key=abc",
  );
  refuses("refuses what is not a URL at all", "", "   ", "support.example.com");

  it("carries content negotiation and no credential", () => {
    const endpoint = readAgUiEndpointUrl(proxy);
    expect(endpoint).not.toBeNull();
    expect([...(endpoint?.headers.keys() ?? [])].sort()).toEqual([
      "accept",
      "content-type",
    ]);
    for (const name of ["authorization", "cookie", "x-api-key", "api-key"]) {
      expect(endpoint?.headers.has(name)).toBe(false);
    }
  });
});

describe("readAgUiEndpoint", () => {
  it("defaults to absent", () => {
    for (const config of [
      null,
      {},
      { supportAgentUrl: "" },
      { supportAgentUrl: "   " },
    ])
      expect(readAgUiEndpoint(config)).toBeNull();
  });

  it("validates the configured URL rather than trusting it", () => {
    expect(
      readAgUiEndpoint({ supportAgentUrl: "http://evil.example" }),
    ).toBeNull();
    expect(
      readAgUiEndpoint({ supportAgentUrl: "https://support.example.com" })?.url,
    ).toBe("https://support.example.com");
  });
});

describe("loadAgUiEndpoint", () => {
  it("remembers an accepted endpoint for the synchronous reader", async () => {
    agUiEndpointSeams.fetchAgUiConfig = async () => ({
      supportAgentUrl: proxy,
    });
    expect((await loadAgUiEndpoint())?.url).toBe(proxy);
    expect(currentAgUiEndpoint()?.url).toBe(proxy);
  });

  it("does not apply an old activation's late config over a newer endpoint", async () => {
    let finish: ((config: AgUiEndpointConfig) => void) | undefined;
    agUiEndpointSeams.fetchAgUiConfig = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    const lease = new AbortController();
    const loading = loadAgUiEndpoint(lease.signal);
    lease.abort();
    applyAgUiEndpoint({ supportAgentUrl: "https://support.example.com/new" });
    finish?.({ supportAgentUrl: "https://support.example.com/old" });
    expect(await loading).toBeNull();
    expect(currentAgUiEndpoint()?.url).toBe("https://support.example.com/new");
  });
  it("leaves the transport off when the deploy serves no config", async () => {
    agUiEndpointSeams.fetchAgUiConfig = async () => null;

    expect(await loadAgUiEndpoint()).toBeNull();
    expect(currentAgUiEndpoint()).toBeNull();
  });

  it("leaves the transport off when the configured URL is refused", () => {
    expect(
      applyAgUiEndpoint({ supportAgentUrl: "http://evil.example" }),
    ).toBeNull();
    expect(currentAgUiEndpoint()).toBeNull();
  });
});
