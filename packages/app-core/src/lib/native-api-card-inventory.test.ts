import { describe, expect, it } from "vitest";
import { connectPlan } from "./connect-plan.js";
import { nativeApiVerificationRequest } from "./native-api-auth.js";
import { projectNativeLithicCards } from "./native-api-lithic.js";
import { nativeApiResourceActions } from "./native-api-resources.js";
import { nativeApiFingerprint, nativeApiTarget } from "./native-api-target.js";
import { paymentFixture } from "./native-payment.test-support.js";

const lithic = {
  id: "lithic",
  wrongVersion: "2024-01-15",
  name: "Lithic",
  key: "raw-key",
  query: "page_size=20",
  headers: [
    ["api-version", "2026-07-01"],
    ["authorization", "owned-key"],
  ],
  token: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
  type: "VIRTUAL",
  project: projectNativeLithicCards,
};
const issuers = [lithic];
describe.each(issuers)("$name native readonly contract", (provider) => {
  const { id, name, key, query, headers, token, type, project } = provider;
  const { preset, plan } = paymentFixture(id);
  const credentials = { api_key: "owned-key" };
  const select = (credential_variant: string) =>
    nativeApiTarget(id, { credential_variant });
  const path = `/v1/cards?${query}`;
  const [sandbox, production] = preset.credential_variants;
  const { verify } = production;
  const variants = (...credential_variants: (typeof sandbox)[]) => ({
    credential_variants,
  });
  const request = (patch: Partial<typeof verify>) =>
    variants(sandbox, { ...production, verify: { ...verify, ...patch } });

  const changes = {
    write: request({ method: "POST" }),
    host: request({ url: `https://other.test${path}` }),
    path: request({ url: `https://api.${id}.com/v1/cards/details?${query}` }),
    count: request({ url: verify.url.replace("20", "100") }),
    expand: request({ url: `${verify.url}&expand=pan` }),
    body: request({ body: "{}" }),
    version: request({ headers: { "api-version": provider.wrongVersion } }),
    "extra-header": request({
      headers: { ...verify.headers, "X-Account": "other" },
    }),
    "auth-override": request({ header: "X-Key" }),
    bearer: { scheme: "Bearer" },
    basic: { basic: { username: "{key}", password: "" } },
    "query-auth": { auth: { kind: "query", parameter: "key" } },
    public: { template_params: [{ name: "host", secret: false }] },
    "extra-secret": {
      additional_credentials: [{ name: "other", required: true, secret: true }],
    },
    origin: { service_urls: [...preset.service_urls, "https://other.test"] },
    "missing-variant": variants(sandbox),
    "extra-variant": variants(sandbox, production, sandbox),
    "duplicate-variant": variants(sandbox, { ...production, id: "sandbox" }),
    "swapped-host": variants({ ...sandbox, verify }, production),
    "default-host": { verify },
  };
  it.each(Object.entries(changes))(
    "refuses changed authority: %s",
    (_, patch) => {
      const result = plan(structuredClone({ ...preset, ...patch }));
      expect(result.refused).toBe(true);
      expect(result.methods).toEqual([]);
    },
  );
  it(`adds one ${name} action without duplicating existing resource registrations`, () => {
    expect(nativeApiResourceActions("datadog", "api-key")).toEqual([
      { id: "provider.monitors.read", label: "List monitors" },
    ]);
    for (const issuer of issuers)
      expect(nativeApiResourceActions(issuer.id, "api-key")).toEqual([
        { id: "provider.cards.read", label: "List cards" },
      ]);
  });
  it.each(["sandbox", "production"])(
    `admits only ${key} bounded %s inventory`,
    async (environment) => {
      expect(connectPlan(id)?.refused).toBe(false);
      const { methods } = plan(preset);
      expect(methods.map(({ kind }: { kind: string }) => kind)).toEqual([
        "api-key",
      ]);
      const target = select(environment);
      const req = nativeApiVerificationRequest(target, credentials);
      const host = environment === "sandbox" ? "sandbox" : "api";
      expect(String(req.url)).toBe(`https://${host}.${id}.com${path}`);
      expect(req.method).toBe("GET");
      expect(req.body).toBeUndefined();
      expect([...req.headers]).toEqual(headers);
      const other = select(
        environment === "sandbox" ? "production" : "sandbox",
      );
      expect(await nativeApiFingerprint(target)).not.toBe(
        await nativeApiFingerprint(other),
      );
    },
  );
  it(`does not invent an admission when the unlisted ${name} preset is missing`, () => {
    expect(plan(null)).toBeUndefined();
  });
  it("defaults only to Sandbox and refuses invented environments", () => {
    expect(nativeApiTarget(id, {}).parameters).toEqual({
      credential_variant: "sandbox",
    });
    expect(() => select("other")).toThrow();
    expect(() => nativeApiTarget(id, credentials)).toThrow();
  });
  const card = { token, state: "OPEN", type };
  const cards = { data: [card], has_more: false };
  it("projects only safe identifiers, states and types", () => {
    const sensitive = {
      ...card,
      pan: "private-pan",
      cvv: "private-cvv",
      memo: "private-memo",
      account_token: "private-account",
      last_four: "1234",
      exp_year: "2027",
    };
    expect(project({ ...cards, data: [sensitive] })).toEqual({
      label: "Showing 1 cards from first page",
      items: [{ id: token, label: `${token} — OPEN (${type})` }],
    });

    expect(project({ data: [], has_more: true })).toEqual({
      label: "Showing 0 cards from first page; more available",
      items: [],
    });
  });
  const invalidPages = [{ ...cards, has_more: "false" }];
  it.each([
    {},
    ...invalidPages,
    { ...cards, data: null },
    { ...cards, data: [{ ...card, token: "private-key" }] },
    { ...cards, data: [{ ...card, state: "OTHER" }] },
    { ...cards, data: [{ ...card, type: "OTHER" }] },
    { ...cards, data: [card, { ...card, token: token.toUpperCase() }] },
    { ...cards, data: Array.from({ length: 21 }, () => card) },
    { ...cards, error: { message: "private-key" } },
    { ...cards, errors: [] },
  ])("refuses malformed, duplicate and oversized inventory %#", (invalid) => {
    expect(() => project(invalid)).toThrow(
      "Provider did not return the expected response",
    );
  });
});
