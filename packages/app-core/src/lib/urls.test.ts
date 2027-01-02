import { afterEach, describe, expect, it, vi } from "vitest";
import { deviceIdentitySeams } from "./device-identity.js";
import {
  normalizeSignInService as signIn,
  signInServiceIsDeployed,
} from "./identity-service.js";
import { applyRuntimeConfig } from "./settings.js";
import * as urls from "./urls.js";

const login = "https://login.example.com";
const identity = "https://example.com/identity";
const loopback = "http://127.0.0.1:8787";
const tailnet = "https://box.tail.ts.net";
const origin = "https://me.github.io";
const page = `${origin}/OpenSesame`;

function rejectsUnsafeBase(normalize: typeof signIn) {
  const api = "https://api.example.test";
  for (const input of [
    "",
    "   ",
    "::not a url::",
    "login.example.com",
    "javascript:alert(1)",
    "http://login.example.com",
    "http://api.example.test",
    "ftp://login.example.com",
    "ftp://127.0.0.1",
    "ftp://box.tail.ts.net",
    "http://user:pw@127.0.0.1:8787",
    "https://user:pw@box.tail.ts.net",
    "https://user:pass@login.example.com",
    `${tailnet}/?x=1`,
    `${tailnet}/#frag`,
    `${login}/?next=/x`,
    `${login}/#frag`,
    `${api}/?next=http://evil.example`,
    `${api}/#x`,
  ])
    expect(normalize(input), input).toBeNull();
}

describe("normalizeSignInService", () => {
  it("keeps an https address without its trailing slash", () => {
    expect(signIn(` ${login}/ `)).toBe(login);
    expect(signIn(`${identity}/`)).toBe(identity);
  });
  it("allows http only on this machine", () => {
    const local = "http://127.0.0.1:8788";
    const host = "http://localhost:8788";
    expect(signIn(local)).toBe(local);
    expect(signIn(`${host}/`)).toBe(host);
    expect(signIn("http://login.example.com")).toBeNull();
  });
  it("refuses what a code may not be requested from", () => {
    rejectsUnsafeBase(signIn);
  });
});
describe("normalizeSignInService trailing slashes", () => {
  it("strips the whole trailing run so requests are not misrouted", () => {
    expect(signIn(`${login}///`)).toBe(login);
    expect(signIn(`${identity}//`)).toBe(identity);
  });
});

describe("signInServiceIsDeployed", () => {
  const corp = "https://id.corp.example";
  afterEach(() => {
    vi.restoreAllMocks();
    applyRuntimeConfig({});
  });
  function deployed(config: string | null, current: string) {
    applyRuntimeConfig(config ? { identityApi: config } : {});
    vi.spyOn(deviceIdentitySeams, "remoteIdentityApi").mockReturnValue(current);
    return signInServiceIsDeployed();
  }
  it("is false when the deployment supplies nothing", () => {
    expect(deployed(null, login)).toBe(false);
  });
  it("is true when the address in use is the deployment's own, slashes aside", () => {
    expect(deployed(`${corp}/`, corp)).toBe(true);
  });
  it("is false once a person has set a different address", () => {
    expect(deployed(corp, login)).toBe(false);
  });
});

describe("api base fences", () => {
  it("tells this machine apart from everywhere else", () => {
    const hosts = [
      "127.9.9.9:8787",
      "localhost:8788",
      "[::1]:8787",
      "app.localhost/",
    ];
    expect(urls.isLoopbackUrl(loopback)).toBe(true);
    for (const host of hosts)
      expect(urls.isLoopbackUrl(`http://${host}`), host).toBe(true);
    const remote = ["https://api.example", "http://10.0.0.5", "not-a-url"];
    for (const url of remote) expect(urls.isLoopbackUrl(url), url).toBe(false);
  });
  it("takes only a base it would let a token travel to", () => {
    for (const base of ["https://api.example.test/base", loopback]) {
      expect(urls.normalizeApiBase(`${base}/`)).toBe(base);
    }
    rejectsUnsafeBase(urls.normalizeApiBase);
  });
  it("lets a tailnet name through without opening the rest of the LAN", () => {
    for (const base of [tailnet, "http://opensesame:18790"]) {
      expect(urls.normalizeTailnetBase(base)).toBe(base);
    }
    expect(urls.normalizeTailnetBase("http://192.168.1.9:18790")).toBeNull();
  });
});

describe("tailnet base fence", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it("rejects credentials, queries, fragments, and non-http(s) schemes", () => {
    rejectsUnsafeBase(urls.normalizeTailnetBase);
    const remote = "https://evil.example";
    expect(urls.normalizeTailnetBase(remote)).toBe(remote);
  });
  it("sends ambient credentials only to this page's own origin", () => {
    vi.stubGlobal("location", { href: `${page}/`, origin });
    const other = "https://other.example";
    expect(urls.isSameOrigin(page)).toBe(true);
    expect(urls.isSameOrigin(other)).toBe(false);
    expect(urls.credentialsFor(page)).toBe("include");
    expect(urls.credentialsFor(other)).toBe("omit");
  });
  it("treats an unparseable base as cross-origin", () => {
    vi.stubGlobal("location", { href: "::no base::", origin: "" });
    expect(urls.isSameOrigin(origin)).toBe(false);
  });
  it("treats a location-less runtime as cross-origin", () => {
    expect(urls.isSameOrigin(origin)).toBe(false);
    expect(urls.credentialsFor(origin)).toBe("omit");
  });
});
