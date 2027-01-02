import { describe, expect, it } from "vitest";
import metadata from "../../../../spec/connectors/self-hosted-config.json" with {
  type: "json",
};
import { connectPlan, connectPlans } from "./connect-plan.js";
import {
  canConfigureAutomatically,
  configurationDefaults,
  configurationPayload,
  fieldGuidance,
  isConnectionCatalogProvider,
  needsScopeSelection,
} from "./connector-guidance.js";
import { linearApplicationManifestUrl } from "./linear-application-manifest.js";
import {
  SelfHostedConfigMetadataSchema,
  defaultSelections,
  selfHostedConfig,
} from "./self-hosted-config.js";

describe("self-hosted connector configuration", () => {
  it("offers Linear's workspace, four app scopes, two user scopes and two webhook resources", () => {
    const config = selfHostedConfig(connectPlan("linear"));
    expect(config?.fields).toEqual([
      {
        name: "workspace",
        label: "Linear workspace",
        placeholder: "Your Linear workspace name or ID",
        required: true,
      },
    ]);
    for (const [key, defaults] of [
      ["appScopes", ["read", "write", "issues:create", "comments:create"]],
      ["userScopes", ["read", "write"]],
      ["webhookResourceTypes", ["Issue", "Comment"]],
    ] as const)
      expect(defaultSelections(config?.[key] ?? []), key).toEqual(defaults);
    expect(config?.webhookResourceTypes.map((choice) => choice.name)).toEqual([
      "Issue",
      "Comment",
      "IssueLabel",
      "Project",
      "Cycle",
      "Reaction",
    ]);
  });

  it("takes OAuth choices from the single connector plan source for every provider", () => {
    for (const plan of connectPlans().filter((item) => !item.refused)) {
      const oauth = plan.methods.find(
        (method) => method.kind === "oauth" && method.preset,
      );
      const scopes =
        oauth?.kind === "oauth" ? (oauth.preset?.scopes ?? []) : [];
      expect(
        selfHostedConfig(plan)?.appScopes.map(({ name, description }) => ({
          name,
          description,
        })),
      ).toEqual(scopes.map(({ name, description }) => ({ name, description })));
      if (plan.id !== "linear")
        expect(selfHostedConfig(plan)?.appScopes).toEqual(scopes);
    }
  });

  it("does not add Linear's fields to unrelated providers or invent a plan", () => {
    const github = selfHostedConfig(connectPlan("github"));
    for (const key of ["fields", "userScopes", "webhookResourceTypes"] as const)
      expect(github?.[key], key).toEqual([]);
    expect(selfHostedConfig(connectPlan("unknown-provider"))).toBeUndefined();
    const plan = connectPlan("github");
    if (!plan) throw new Error("Missing Github plan fixture");
    expect(
      selfHostedConfig({ ...plan, id: "unknown-provider", refused: true }),
    ).toBeUndefined();
  });

  it("returns isolated form choices so editing one connector cannot change another", () => {
    const first = selfHostedConfig(connectPlan("linear"));
    if (!first) throw new Error("Linear configuration missing");
    first.appScopes[0].default = false;
    first.fields[0].label = "Changed";
    first.webhookResourceTypes[0].name = "Changed";
    const second = selfHostedConfig(connectPlan("linear"));
    expect(defaultSelections(second?.appScopes ?? [])).toContain("read");
    expect(second?.fields[0].label).toBe("Linear workspace");
    expect(second?.webhookResourceTypes[0].name).toBe("Issue");
    expect(connectPlan("linear")?.name).toBe("Linear");
  });

  it("rejects stale metadata, duplicate choices and defaults the provider does not support", () => {
    const { linear } = metadata.providers;
    const [issue] = linear.webhookResourceTypes;
    const schema = SelfHostedConfigMetadataSchema;
    expect(schema.safeParse(metadata).success).toBe(true);
    const invalid = [
      { ...metadata, version: 2 },
      { version: 1, providers: { unknown: linear } },
      ...[
        { appScopeDefaults: ["vercel-token"] },
        { appScopeDefaults: ["read", "read"] },
        { webhookResourceTypes: [issue, issue] },
      ].map((overrides) => ({
        ...metadata,
        providers: { linear: { ...linear, ...overrides } },
      })),
    ];
    for (const candidate of invalid)
      expect(schema.safeParse(candidate).success).toBe(false);
  });
});

describe("connector setup guidance", () => {
  function guidance(
    name: string,
    label: string,
    secret: boolean,
    required = true,
  ) {
    return fieldGuidance({ name, label, secret, required });
  }

  it("provides visible field help and safe examples", () => {
    for (const [name, label, secret, sample] of [
      ["recipients", "Recipients", false, "age1"],
      ["custom_secret", "Custom secret", true, "Paste"],
    ] as const) {
      expect(guidance(name, label, secret).placeholder, name).toContain(sample);
    }
  });

  it("never describes required fields as optional", () => {
    for (const [name, secret] of [
      ["session_token", true],
      ["namespace", false],
    ] as const) {
      const { help, placeholder } = guidance(name, name, secret);
      expect(`${help} ${placeholder}`, name).not.toMatch(
        /optional|leave blank/i,
      );
    }
  });

  it("fills only stable local defaults", () => {
    for (const [id, expected] of [
      ["keychain", { service: "opensesame" }],
      ["plain", { namespace: "opensesame" }],
      ["aws-kms", {}],
      ["better-auth", { api_key_header: "x-api-key", config_id: "default" }],
    ] as const)
      expect(configurationDefaults({ id }), id).toEqual(expected);
  });

  it("identifies providers the Host can configure without user input", () => {
    for (const autoConfigurable of [true, false]) {
      expect(canConfigureAutomatically({ autoConfigurable })).toBe(
        autoConfigurable,
      );
    }
    for (const [id, autoConfigurable, expected] of [
      ["github", false, true],
      ["age", false, false],
      ["webcrypto", true, false],
    ] as const)
      expect(isConnectionCatalogProvider({ id, autoConfigurable }), id).toBe(
        expected,
      );
  });

  it("derives the Auth0 Management API audience from its tenant domain", () => {
    const values = {
      domain: "https://tenant.us.auth0.com/",
      client_id: " client ",
      client_secret: " secret ",
      audience: "",
    };
    expect(configurationPayload({ id: "auth0" }, values)).toEqual({
      domain: "tenant.us.auth0.com",
      client_id: "client",
      client_secret: "secret",
      audience: "https://tenant.us.auth0.com/api/v2/",
    });
  });

  it("explains when to use the existing AWS settings", () => {
    const field = guidance("access_key_id", "Access key ID", false, false);
    expect(field.help).toContain("use your AWS settings");
  });

  it("allows providers whose protocol has no scope vocabulary", () => {
    const read = {
      name: "read",
      description: "Read data",
      sensitive: false,
      default: false,
    };
    expect(needsScopeSelection({ scopes: [] }, [])).toBe(false);
    expect(needsScopeSelection({ scopes: [read] }, [])).toBe(true);
  });
});

describe("Linear OAuth application manifest URL", () => {
  it("prefills only the browser callback, public app metadata and authorization-code grant", () => {
    const url = new URL(
      linearApplicationManifestUrl({
        redirectUri: "https://app.example/auth/linear.html",
        appUrl: "https://app.example/",
      }),
    );
    expect(url.origin + url.pathname).toBe(
      "https://linear.app/settings/api/applications/new",
    );
    const params = url.searchParams;
    for (const [name, value] of [
      ["distribution", "private"],
      ["developer.name", "OpenSesame"],
      ["oauth.client_name", "OpenSesame"],
      ["oauth.client_uri", "https://app.example/"],
    ])
      expect(params.get(name), name).toBe(value);
    expect(params.getAll("oauth.redirect_uris")).toEqual([
      "https://app.example/auth/linear.html",
    ]);
    expect(params.getAll("oauth.grant_types")).toEqual(["authorization_code"]);
    expect(params.has("webhook.url")).toBe(false);
  });
});
