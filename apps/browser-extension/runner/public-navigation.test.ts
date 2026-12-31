// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  navigatePublic,
  publicPage,
  readPublicLinks,
} from "./public-navigation";
import { SealedKv } from "./store";
import { MemoryStore, useTestDeviceKey } from "./test-support/memory";

const start = "https://books.example/";
const menu = '<a href="/staff">Sign in</a><a href="/reader">Library desk</a>';
const form =
  '<form method="post"><input type="text"><input type="password"></form>';

afterEach(() => vi.unstubAllGlobals());

it("excludes foreign, destructive and transient destinations", () => {
  const origin = new URL(start).origin;
  for (const page of [
    "http://books.example/",
    "https://elsewhere.example/",
    "https://user@books.example/",
    `${start}sign-out`,
    `${start}login?state=private`,
    `${start}reset#fragment`,
    `${start}confirm-account`,
  ]) {
    expect(publicPage(page, origin)).toBe(false);
  }
  expect(
    readPublicLinks(
      `<a href="//other.example">Login</a><a hidden href="/invisible">Login</a>${menu}`,
      start,
      false,
    ),
  ).toHaveLength(2);
});

it.each([
  "Verify you are human",
  "CAPTCHA",
  "<iframe></iframe>",
  '<input autocomplete="one-time-code">',
  "<div data-sitekey='key'></div>",
  "Security check",
])("stops before a challenge even at a remembered boundary (%s)", (marker) => {
  for (const terminal of [false, true, "discover"] as const)
    expect(() =>
      readPublicLinks(marker + form + menu, start, terminal),
    ).toThrow();
});

it("recognizes a username whose type defaults to text", () => {
  const implicit = form.replace('type="text"', 'name="username"');
  for (const mode of [true, "discover"] as const)
    expect(readPublicLinks(implicit, start, mode)).toEqual([]);
});

it("offers no link from a page whose body is hidden", () => {
  expect(() =>
    readPublicLinks(`<body hidden>${menu}</body>`, start, false),
  ).toThrow("handoff");
});

it("does not mistake registration or a foreign POST for a sign-in", () => {
  for (const html of [
    form.replace("password", 'password" autocomplete="new-password'),
    form.replace("<form", '<form action="https://other.example/login"'),
    form + form,
  ])
    expect(() => readPublicLinks(html, start, "discover")).toThrow();
});

it("requires confirmation for manual overrides and never tries another path after a denial", async () => {
  useTestDeviceKey();
  const kv = new SealedKv(new MemoryStore());
  let status = 200;
  const get = vi.fn(async (url: string, options: RequestInit) => {
    expect(options).toMatchObject({
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
    });
    const code = url === start ? 200 : status;
    return {
      url,
      status: code,
      ok: code === 200,
      headers: new Headers({ "content-type": "text/html" }),
      text: async () =>
        url === start ? menu : code === 200 ? form : "Security check",
    };
  });
  vi.stubGlobal("fetch", get);
  const ask = vi.fn(async () => 1);
  const run = (teach = false, session = new AbortController()) =>
    navigatePublic(kv, start, "", teach, ask, session.signal, () => {});
  const cold = await run();
  expect(cold.destination).toBe(`${start}staff`);
  await cold.save?.();
  const session = new AbortController();
  const cancelled = await run(true, session);
  session.abort();
  await expect(cancelled.save?.()).rejects.toThrow();
  expect((await run()).destination).toBe(`${start}staff`);
  const replacement = await run(true);
  await replacement.save?.();
  expect((await run()).destination).toBe(`${start}reader`);
  expect(ask).toHaveBeenCalledTimes(2);
  for (const code of [403, 429, 410, 503]) {
    status = code;
    get.mockClear();
    await expect(run()).rejects.toThrow();
    expect(get).toHaveBeenCalledTimes(2);
    expect(ask).toHaveBeenCalledTimes(2);
  }
});
