import { describe, expect, it } from "vitest";
import { connectPlan } from "./connect-plan.js";
import { projectNativeAgentcardOrganization } from "./native-api-agentcard.js";
import { nativeApiVerificationRequest } from "./native-api-auth.js";
import { projectNativeLithicCards } from "./native-api-lithic.js";
import { projectNativePrivacyCards } from "./native-api-privacy.js";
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
const privacy = {
  id: "privacy",
  wrongVersion: "invented",
  name: "Privacy",
  key: "api-key-prefixed",
  query: "page=1&page_size=20",
  headers: [["authorization", "api-key owned-key"]],
  token: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
  type: "UNLOCKED",
  project: projectNativePrivacyCards,
};

const issuers = [lithic, privacy];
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
  const cases =
    id === "privacy"
      ? {
          ...changes,
          page: request({ url: verify.url.replace("page=1", "page=2") }),
          "bare-key": { scheme: null },
        }
      : changes;
  it.each(Object.entries(cases))(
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
  const cards =
    id === "lithic"
      ? { data: [card], has_more: false }
      : { data: [card], page: 1, total_entries: 1, total_pages: 1 };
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
    if (id === "lithic") {
      expect(project({ data: [], has_more: true })).toEqual({
        label: "Showing 0 cards from first page; more available",
        items: [],
      });
    } else {
      expect(
        project({ ...cards, total_entries: 21, total_pages: 2 }),
      ).toMatchObject({
        label: "Showing 1 cards from first page; more available",
      });
      for (const total_pages of [0, 1])
        expect(
          project({ data: [], page: 1, total_entries: 0, total_pages }),
        ).toEqual({ label: "Showing 0 cards from first page", items: [] });
    }
  });
  const invalidPages =
    id === "lithic"
      ? [{ ...cards, has_more: "false" }]
      : [
          ...[2, "1"].map((page) => ({ ...cards, page })),
          ...["1", -1, 0, Number.MAX_SAFE_INTEGER + 1].map((total_entries) => ({
            ...cards,
            total_entries,
          })),
          ...[0, -1, "1", 2].map((total_pages) => ({ ...cards, total_pages })),
          { data: [], page: 1, total_entries: 0, total_pages: 2 },
          { ...cards, data: [] },
        ];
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

const { preset, plan } = paymentFixture("agentcard");

const organization = {
  object: "api_v2",
  organization_id: "owned-organization",
  test_mode: true,
};
const verifyPatch = (patch: Partial<typeof preset.verify>) => ({
  verify: { ...preset.verify, ...patch },
});
const urlSuffix = (suffix: string) =>
  verifyPatch({ url: preset.verify.url + suffix });
const agentChanges = {
  write: verifyPatch({ method: "POST" }),
  "member-path": urlSuffix("/cards"),
  "vault-path": urlSuffix("/vault_cards?user_id=owned-user"),
  host: verifyPatch({ url: "https://other.test/api/v2" }),
  query: urlSuffix("?user_id=owned-user"),
  header: { header: "X-Member-Token" },
  scheme: { scheme: "api-key" },
  basic: { basic: { username: "{key}", password: "private" } },
  body: verifyPatch({ body: "{}" }),
  version: verifyPatch({ headers: { "X-API-Version": "invented" } }),
  override: verifyPatch({ header: "X-Key" }),
  field: verifyPatch({ account_field: "org_id" }),
  public: { template_params: [{ name: "user_id", secret: false }] },
  private: {
    additional_credentials: [
      { name: "member_token", required: true, secret: true },
    ],
  },
  variant: { credential_variants: [{ id: "member", label: "Member" }] },
  origin: { service_urls: [...preset.service_urls, "https://other.test"] },
};
describe("Agentcard platform organization contract", () => {
  it("uses only the platform Bearer and exact v2 organization endpoint", () => {
    expect(connectPlan("agentcard")).toMatchObject({ refused: false });
    expect(connectPlan("agentcard")?.methods.map((m) => m.kind)).toEqual([
      "api-key",
    ]);
    const target = nativeApiTarget("agentcard", {});
    expect(target.classification.publicParameters).toEqual([]);
    expect(target.classification.privateCredentials).toEqual(["api_key"]);
    const request = nativeApiVerificationRequest(target, {
      api_key: "agentcard-owned-platform~token",
    });
    expect(String(request.url)).toBe("https://api.agentcard.sh/api/v2");
    expect(request.method).toBe("GET");
    expect(request.body).toBeUndefined();
    expect([...request.headers]).toEqual([
      ["authorization", "Bearer agentcard-owned-platform~token"],
    ]);
    expect(nativeApiResourceActions("agentcard", "api-key")).toEqual([
      { id: "provider.organization.read", label: "Read platform organization" },
    ]);
  });
  it.each(Object.entries(agentChanges))(
    "refuses changed authority %s",
    (_, patch) => {
      const row = structuredClone({ ...preset, ...patch });
      expect(plan(row)).toMatchObject({ refused: true, methods: [] });
    },
  );
  it("refuses the registered partner when its exact readonly contract is absent", () => {
    expect(plan(null)).toMatchObject({ refused: true, methods: [] });
  });
  it.each([true, false])(
    "consumes actual credential mode %s without assuming an environment from host",
    (test_mode) => {
      const mode = test_mode ? "test mode" : "production";
      expect(
        projectNativeAgentcardOrganization({
          ...organization,
          test_mode,
          mode: test_mode ? "sandbox" : "production",
        }),
      ).toEqual({
        label: `Agentcard platform organization (${mode})`,
        items: [
          { id: "owned-organization", label: `owned-organization — ${mode}` },
        ],
      });
    },
  );
  it("treats organization IDs as opaque and excludes all token/card/member/unknown fields", () => {
    expect(
      projectNativeAgentcardOrganization({
        ...organization,
        organization_id: "legacy-unprefixed",
        access_token: "private-token",
        credentials: { number: "private-pan", cvc: "private-cvc" },
        user_id: "private-member",
        cards: [{}],
        next_page: "https://other.test/private",
      }),
    ).toEqual({
      label: "Agentcard platform organization (test mode)",
      items: [
        { id: "legacy-unprefixed", label: "legacy-unprefixed — test mode" },
      ],
    });
  });
  it.each([
    null,
    [],
    {},
    { object: "api_v2", test_mode: true },
    { object: "api_v2", org_id: "wrong-wire-name", test_mode: true },
    { object: "card", organization_id: "owned", test_mode: true },
    { ...organization, test_mode: "true" },
    { ...organization, organization_id: "" },
    { ...organization, organization_id: " " },
    { ...organization, organization_id: "x".repeat(257) },
    { ...organization, organization_id: "line\nbreak" },
    { ...organization, mode: "production" },
    { ...organization, test_mode: false, mode: "sandbox" },
    { ...organization, error: { code: "unauthorized" } },
    { ...organization, errors: [] },
    { attached_cards: [], cards: [] },
  ])(
    "refuses missing, member-token, contradictory or malformed organization response %#",
    (invalid) => {
      expect(() => projectNativeAgentcardOrganization(invalid)).toThrow(
        "Provider did not return the expected response",
      );
    },
  );
});
