import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readJsonObject } from "@opensesame/os-domain";
import { describe, expect, it, vi } from "vitest";
import {
  renderModule,
  renderPlanJson,
} from "../../scripts/emit-connect-presets.mjs";
import type { WebStorage } from "../ports.js";
import {
  authorizeBody,
  createBody,
  draftProblems,
  oauthDraftFrom,
} from "./connect-create.js";
import {
  connectSubjectId,
  initialDraftState,
  toConnectorDraft,
  withParam,
} from "./connect-draft.js";
import {
  type ConnectPlan,
  connectPlan,
  connectPlans,
  fillTemplate,
  hasOpenTemplate,
  isConnectable,
  preferredMethod,
} from "./connect-plan.js";
import { CONNECT_PLAN_JSON } from "./connect-presets.generated.js";
import { updateBody } from "./connect-update.js";

function memoryStore(): WebStorage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key: (index) => [...map.keys()][index] ?? null,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

import { assertConnectAccepts } from "./vercel-connect-schema.test-support.js";

const here = dirname(fileURLToPath(import.meta.url));
const services = JSON.parse(
  readFileSync(
    join(here, "../../../../spec/connectors/connect-services.json"),
    "utf8",
  ),
);

/** What a person would type: a client, a key, and any domain the preset names. */
function filled(
  plan: ConnectPlan,
  kind: ConnectPlan["methods"][number]["kind"],
) {
  let state = initialDraftState(plan, kind);
  const method = plan.methods.find((m) => m.kind === kind);
  const params =
    method?.kind === "oauth"
      ? (method.preset?.templateParams ?? [])
      : method?.kind === "api-key"
        ? (method.preset?.templateParams ?? [])
        : [];
  for (const param of params)
    state = withParam(state, plan, param.name, "acme.example.com");
  if (kind === "oauth" && !state.oauth.serverUrl) {
    state = {
      ...state,
      oauth: {
        ...state.oauth,
        serverUrl: "https://auth.example.com",
        authorizationEndpoint: "https://auth.example.com/authorize",
        tokenEndpoint: "https://auth.example.com/token",
      },
    };
  }
  return {
    ...state,
    oauth: {
      ...state.oauth,
      clientId: "client-id",
      clientSecret: "client-secret",
    },
    mcpClientId: "client-id",
    mcpClientSecret: "client-secret",
    keySubject: "app" as const,
    key: "key-value",
    serviceUrls: state.serviceUrls.length
      ? state.serviceUrls.map((url) =>
          fillTemplate(url, {
            ...Object.fromEntries(params.map((p) => [p.name, "acme"])),
          }),
        )
      : ["https://api.example.com"],
  };
}

describe("connector plans", () => {
  it("validates no plan on import or on a lookup, only when the catalog is drawn", async () => {
    // The catalog module is on every page's boot path, the sign-in popup's
    // too: a schema pass over every plan there delayed first paint.
    vi.resetModules();
    const plans = await import("./connect-plan.js");
    const parse = vi.spyOn(plans.ConnectPlanSchema, "parse");
    const catalog = await import("./vercel-connect-catalog.js");
    expect(catalog.isVercelConnectable("resend")).toBe(true);
    expect(catalog.isVercelConnectable("stripe")).toBe(true);
    expect(catalog.isVercelCatalogId("github")).toBe(false);
    expect(parse).not.toHaveBeenCalled();
    expect(catalog.vercelConnectCatalog().length).toBeGreaterThan(150);
    expect(parse).toHaveBeenCalled();
    parse.mockRestore();
  });

  it("embeds exactly what the specs say", () => {
    const rendered = renderModule();
    expect(rendered).toContain(`"${services.pinned_at}"`);
    expect(CONNECT_PLAN_JSON).toEqual(renderPlanJson());
  });

  it("covers every service in Vercel Connect's registry", () => {
    for (const row of services.services) {
      expect(connectPlan(row.service), row.service).toBeDefined();
    }
  });

  it("offers a way in for every connectable service — no blank page", () => {
    const blank = connectPlans().filter(
      (plan) => !plan.refused && plan.methods.length === 0,
    );
    expect(blank.map((plan) => plan.id)).toEqual([]);
    for (const plan of connectPlans().filter(isConnectable)) {
      expect(preferredMethod(plan), plan.id).toBeDefined();
    }
  });

  it("offers only the compiled read-only payment contracts", () => {
    const stripe = connectPlan("stripe");
    expect(stripe?.refused).toBe(false);
    expect(stripe?.methods.map((method) => method.kind)).toEqual(["api-key"]);
    for (const id of [
      "agentcard",
      "stripe",
      "stripe-issuing",
      "stripe-vault",
      "razorpay",
      "lithic",
      "privacy",
      "marqeta",
    ]) {
      expect(connectPlan(id)?.refused, id).toBe(false);
      expect(
        connectPlan(id)?.methods.map((method) => method.kind),
        id,
      ).toEqual(["api-key"]);
    }
    expect(connectPlan("unknown-native-payment")).toBeUndefined();
    expect(connectPlan("stripe-issuing")?.refused).toBe(false);
    expect(
      connectPlan("stripe-issuing")?.methods.map((method) => method.kind),
    ).toEqual(["api-key"]);
    expect(connectPlan("resend")?.refused).toBe(false);
  });

  it.each([
    null,
    { method: "POST", url: "https://api.stripe.com/v1/balance" },
    { method: "GET", url: "https://api.stripe.com/v1/charges" },
  ])(
    "does not enable another Stripe method when its read-only contract is missing or changed %#",
    (verify) => {
      const plans = renderPlanJson(
        services,
        {
          oauth: [],
          api_key: [
            {
              service: "stripe",
              header: "Authorization",
              scheme: "Bearer",
              verify,
            },
          ],
        },
        { providers: [] },
      );
      const stripe = plans
        .map((row) => JSON.parse(row))
        .find((row) => row.id === "stripe");
      expect(stripe?.refused).toBe(true);
      expect(stripe?.methods).toEqual([]);
    },
  );

  it.each([
    "missing",
    "write",
    "host",
    "path",
    "expand",
    "version",
    "header",
    "scheme",
    "catalog",
  ])("retains refusal for altered Issuing read metadata %s", (change) => {
    const verify = {
      method: "GET",
      url: "https://api.stripe.com/v1/issuing/cards?limit=20",
      headers: { "Stripe-Version": "2026-09-30.endive" },
    };
    if (change === "write") verify.method = "POST";
    if (change === "host")
      verify.url = "https://other.test/v1/issuing/cards?limit=20";
    if (change === "path")
      verify.url = "https://api.stripe.com/v1/issuing/cardholders?limit=20";
    if (change === "expand") verify.url += "&expand[]=data.number";
    if (change === "version") verify.headers["Stripe-Version"] = "invalid";
    const catalog = {
      providers: [
        {
          id: "stripe-issuing",
          category: change === "catalog" ? "developer" : "wallet",
          auth: { kind: "api_key" },
        },
      ],
    };
    const plans = renderPlanJson(
      services,
      {
        oauth: [],
        api_key: [
          {
            service: "stripe-issuing",
            header: change === "header" ? "X-Other" : "Authorization",
            scheme: change === "scheme" ? "Basic" : "Bearer",
            verify:
              change === "missing" || change === "catalog" ? null : verify,
          },
        ],
      },
      catalog,
    );
    const plan = plans
      .map((row) => JSON.parse(row))
      .find((row) => row.id === "stripe-issuing");
    expect(plan.refused).toBe(true);
    expect(plan.methods).toEqual([]);
  });

  it("fills and reports placeholders", () => {
    expect(
      fillTemplate("https://{domain}/oauth2", {
        domain: "https://acme.okta.com/",
      }),
    ).toBe("https://acme.okta.com/oauth2");
    expect(hasOpenTemplate("https://{domain}/x")).toBe(true);
    expect(
      hasOpenTemplate(fillTemplate("https://{domain}/x", { domain: "a" })),
    ).toBe(false);
  });
});

describe("create bodies Connect accepts, for every plan and method", () => {
  const cases = connectPlans()
    .filter(isConnectable)
    .flatMap((plan) =>
      plan.methods.map((method) => [plan, method.kind] as const),
    );

  it.each(
    cases.map(([plan, kind]) => [`${plan.id} · ${kind}`, plan, kind] as const),
  )("%s", (_label, plan, kind) => {
    const draft = toConnectorDraft(filled(plan, kind));
    expect(draftProblems(draft)).toEqual([]);
    const body = createBody(plan, draft);
    assertConnectAccepts(body);
    expect(body.service).toBeTruthy();
    if (kind === "oauth") {
      // Never a bare service: the OAuth server and client ride along.
      const data = readJsonObject(body.data) ?? {};
      expect(data.clientId).toBe("client-id");
      expect(data.serverConfig).toBeTruthy();
    }
  });
});

describe("drafts", () => {
  const resend = connectPlan("resend");

  it("opens on the method that asks the least", () => {
    if (!resend) throw new Error("resend plan missing");
    expect(initialDraftState(resend).method).toBe("mcp");
  });

  it("names what is missing instead of creating a blank connector", () => {
    const google = connectPlan("google");
    if (!google) throw new Error("google plan missing");
    const draft = toConnectorDraft(initialDraftState(google, "oauth"));
    expect(draftProblems(draft).join(" ")).toMatch(/client ID/);
  });

  it("lets Vercel register the client where the server registers its own", () => {
    if (!resend) throw new Error("resend plan missing");
    const draft = toConnectorDraft(initialDraftState(resend, "oauth"));
    expect(draftProblems(draft)).toEqual([]);
    const body = createBody(resend, draft);
    expect(body).toMatchObject({
      service: "resend",
      connectionMethod: "oauth",
    });
    assertConnectAccepts(body);
  });

  it("keeps a stored client secret when the field is left blank", () => {
    const preset = connectPlans()
      .flatMap((plan) => plan.methods)
      .find((method) => method.kind === "oauth" && method.preset);
    if (preset?.kind !== "oauth" || !preset.preset) return;
    const oauth = { ...oauthDraftFrom(preset.preset), clientId: "c" };
    const body = updateBody({ kind: "oauth", name: "n", uid: "", oauth });
    expect(JSON.stringify(body)).not.toMatch(/clientSecret/);
  });

  it("authorizes on behalf of a person", () => {
    expect(authorizeBody({ type: "user", id: "prn_1" }, ["read"])).toEqual({
      subject: { type: "user", id: "prn_1" },
      scopes: ["read"],
    });
  });

  it("keys a person's tokens by principal, or by the vault instance when signed out", () => {
    const store = memoryStore();
    expect(connectSubjectId("prn_1", "tomb", store)).toBe("prn_1");
    // No durable instance id means no signed-out subject: a vault name is
    // not an identity and must never inherit another vault's token.
    expect(connectSubjectId(null, "personal", store)).toBeNull();
    expect(connectSubjectId(null, "personal", memoryStore())).toBeNull();
    expect(connectSubjectId(" ", "", store)).toBeNull();
    const instanceStore = memoryStore();
    const firstVault = connectSubjectId(
      null,
      "personal",
      instanceStore,
      "vault-one",
    );
    expect(firstVault).toMatch(/^local-[0-9a-f]{32}$/);
    expect(connectSubjectId(null, "personal", instanceStore, "vault-one")).toBe(
      firstVault,
    );
    expect(
      connectSubjectId(null, "personal", instanceStore, "vault-two"),
    ).not.toBe(firstVault);
    expect(connectSubjectId(null, "personal", undefined)).toBeNull();
  });
});

describe("one definition (ADR 0139)", () => {
  // SAFETY: fixture — the checked-in catalog.json matches this schema (ADR 0139).
  const catalog = JSON.parse(
    readFileSync(
      join(here, "../../../../spec/connectors/catalog.json"),
      "utf8",
    ),
  ) as {
    providers: {
      id: string;
      auth: {
        kind: string;
        authorize_url?: string;
        token_url?: string;
        token_auth?: string;
      };
    }[];
  };

  it("agrees with the integration catalog wherever both describe a provider", () => {
    const drift: string[] = [];
    for (const row of catalog.providers) {
      if (row.auth.kind !== "oauth2_authorization_code") continue;
      const method = connectPlan(row.id)?.methods.find(
        (m) => m.kind === "oauth",
      );
      if (method?.kind !== "oauth" || !method.preset) continue;
      const p = method.preset;
      if (p.authorizationEndpoint !== row.auth.authorize_url)
        drift.push(`${row.id} authorize`);
      if (p.tokenEndpoint !== row.auth.token_url) drift.push(`${row.id} token`);
      if (p.tokenAuth !== row.auth.token_auth)
        drift.push(`${row.id} client auth`);
    }
    expect(drift).toEqual([]);
  });
});
