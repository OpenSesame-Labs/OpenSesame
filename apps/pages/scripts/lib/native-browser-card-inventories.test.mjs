/** @vitest-environment node */
import { CONNECT_PLAN_JSON } from "@opensesame/app-core/lib/connect-presets.generated.js";
import { projectNativeAgentcardOrganization } from "@opensesame/app-core/lib/native-api-agentcard.js";
import { projectNativeLithicCards } from "@opensesame/app-core/lib/native-api-lithic.js";
import { projectNativeMarqetaUsers } from "@opensesame/app-core/lib/native-api-marqeta.js";
import { projectNativePrivacyCards } from "@opensesame/app-core/lib/native-api-privacy.js";
import { projectNativeRazorpayPayments } from "@opensesame/app-core/lib/native-api-razorpay.js";
import { describe, expect, it } from "vitest";
import { nativeApiFixture } from "./native-browser-provider-fixtures.mjs";

const plans = CONNECT_PLAN_JSON.map((text) => JSON.parse(text));

function checkedFixture(plan, project, environment) {
  expect(plan.refused).toBe(false);
  expect(plan.methods.map((method) => method.kind)).toEqual(["api-key"]);
  const fixture = nativeApiFixture(plan, environment);
  expect(project(fixture.reply)).toEqual(fixture.read.result);
  expect(project(fixture.read.reply)).toEqual(fixture.read.result);
  return fixture;
}

function checkIndependentLists(first, plan, key, environment, other) {
  first.reply[key].length = 0;
  first.read.reply[key].length = 0;
  expect(nativeApiFixture(plan, environment).reply[key]).toHaveLength(1);
  expect(nativeApiFixture(plan, other).read.reply[key]).toHaveLength(1);
}

describe.each([
  {
    id: "lithic",
    project: projectNativeLithicCards,
    scheme: null,
    headers: { "api-version": "2026-07-01" },
    query: "page_size=20",
  },
  {
    id: "privacy",
    project: projectNativePrivacyCards,
    scheme: "api-key",
    headers: {},
    query: "page=1&page_size=20",
  },
])("$id card inventory", ({ id, project, scheme, headers, query }) => {
  const plan = plans.find((row) => row.id === id);
  it.each(["sandbox", "production"])(
    "aligns the actual generated %s credential and resource fixture",
    (environment) => {
      const fixture = checkedFixture(plan, project, environment);
      expect(fixture.parameters).toEqual({ credential_variant: environment });
      expect(fixture.preset.auth).toEqual({
        kind: "header",
        header: "Authorization",
        scheme,
        valueTemplate: null,
      });
      expect(fixture.preset.verify).toMatchObject({
        method: "GET",
        url: `https://${environment === "sandbox" ? "sandbox" : "api"}.${id}.com/v1/cards?${query}`,
        headers,
      });
      expect(fixture.read.url).toBe(fixture.preset.verify.url);
      expect(fixture.read.headers).toEqual(headers);
    },
  );
  it("does not share mutable inventory between fixture instances or environments", () => {
    const first = nativeApiFixture(plan, "sandbox");
    checkIndependentLists(first, plan, "data", "sandbox", "production");
  });
  it("projects no private card details from the browser authority response", () => {
    const fixture = nativeApiFixture(plan);
    Object.assign(fixture.reply.data[0], {
      pan: "private-pan",
      cvv: "private-cvv",
      memo: "private-memo",
    });
    expect(project(fixture.reply)).toEqual(fixture.read.result);
  });
});

const agentcard = plans.find((row) => row.id === "agentcard");
it("aligns the compiled platform Bearer endpoint and actual safe organization projection", () => {
  const fixture = checkedFixture(agentcard, projectNativeAgentcardOrganization);
  expect(fixture.preset.auth).toEqual({
    kind: "header",
    header: "Authorization",
    scheme: "Bearer",
    valueTemplate: null,
  });
  expect(fixture.parameters).toEqual({});
  expect(fixture.preset.credentialVariants).toEqual([]);
  expect(fixture.read.url).toBe("https://api.agentcard.sh/api/v2");
  expect(fixture.read.method).toBe("GET");
  expect(fixture.read.headers).toEqual({});
});
it("keeps synthetic platform replies isolated across fixture owners", () => {
  const a = nativeApiFixture(agentcard);
  a.reply.organization_id = "other";
  a.read.reply.test_mode = false;
  const b = nativeApiFixture(agentcard);
  expect(b.reply.organization_id).toBe("owned-organization");
  expect(b.read.reply.test_mode).toBe(true);
});

const marqeta = plans.find((row) => row.id === "marqeta");
it.each(["sandbox", "program"])(
  "aligns the actual generated %s Basic pair, host and filtered inventory",
  (environment) => {
    const fixture = checkedFixture(
      marqeta,
      projectNativeMarqetaUsers,
      environment,
    );
    expect(fixture.parameters.credential_variant).toBe(environment);
    if (environment === "program")
      expect(fixture.parameters.program_host).toBe("program-api.example.test");
    expect(fixture.preset.auth).toEqual({
      kind: "basic",
      username: "{key}",
      password: "{admin_access_token}",
    });
    expect(fixture.preset.additionalCredentials).toMatchObject([
      { name: "admin_access_token", required: true, secret: true },
    ]);
    expect(fixture.credentials.admin_access_token).toBeTruthy();
    expect(fixture.read.url).toBe(
      `https://${environment === "sandbox" ? "sandbox-api.marqeta.com" : "program-api.example.test"}/v3/users?count=10&start_index=0&fields=token%2Cactive`,
    );
    expect(fixture.preset.verify).toMatchObject({ method: "GET", headers: {} });
    expect(fixture.read.headers).toEqual({});
  },
);
it("keeps documented responses independent between fixture instances and strips personal fields", () => {
  const first = nativeApiFixture(marqeta);
  Object.assign(first.reply.data[0], {
    first_name: "private-name",
    password: "private-password",
    identifications: [{ value: "private-identity" }],
  });
  expect(projectNativeMarqetaUsers(first.reply)).toEqual(first.read.result);
  checkIndependentLists(first, marqeta, "data", undefined, "program");
});

const razorpay = plans.find((row) => row.id === "razorpay");
describe("Razorpay documented readonly browser fixture", () => {
  it("feeds the actual generated GET/Basic two-secret fixture to the strict production projector", () => {
    const fixture = checkedFixture(razorpay, projectNativeRazorpayPayments);
    expect(fixture.preset.auth).toEqual({
      kind: "basic",
      username: "{key}",
      password: "{key_secret}",
    });
    expect(fixture.preset.additionalCredentials).toEqual([
      {
        name: "key_secret",
        label: "Key Secret",
        placeholder: "",
        required: true,
        secret: true,
      },
    ]);
    expect(fixture.preset.verify).toMatchObject({
      method: "GET",
      url: "https://api.razorpay.com/v1/payments?count=20&skip=0",
      headers: {},
      requiredFields: ["entity", "count", "items"],
    });
    expect(fixture.credentials.key_secret).toBeTruthy();
  });
  it("keeps documented typed arrays independent between fixture runs", () => {
    const first = nativeApiFixture(razorpay);
    checkIndependentLists(first, razorpay, "items");
  });
  it("rejects the generic string placeholders that would corrupt payment verification", () => {
    expect(() =>
      projectNativeRazorpayPayments({
        ...nativeApiFixture(razorpay).reply,
        count: "contract-count",
        items: "contract-items",
      }),
    ).toThrow("expected response");
  });
  it("never retains private customer or card details in the common resource result", () => {
    const fixture = nativeApiFixture(razorpay);
    Object.assign(fixture.reply.items[0], {
      email: "private@example.test",
      contact: "private-contact",
      card: { number: "private-card" },
      bank: "private-bank",
      upi: { vpa: "private-upi" },
      notes: { private: "private-notes" },
    });
    expect(projectNativeRazorpayPayments(fixture.reply)).toEqual(
      fixture.read.result,
    );
  });
});
