import { assert, describe, expect, it } from "vitest";
import presets from "../../../../spec/connectors/connect-presets.json" with {
  type: "json",
};
import { type ConnectPlan, connectPlan, connectPlans } from "./connect-plan.js";
// Presets own connection details. The catalog owns names and categories (ADRs 0139 and 0147).
import { ProviderVerificationSchema } from "./connect-provider-auth-schema.js";
import { catalogProvider } from "./connector-catalog.js";
import {
  nativeApiHeaders,
  nativeApiVerificationRequest,
} from "./native-api-auth.js";
import { nativeApiTarget } from "./native-api-target.js";
import { nativeBrowserApiPolicy } from "./native-browser-policy.js";

function expectPlan(id: string, name: string, category: string) {
  expect(connectPlan(id), id).toMatchObject({ name, category });
}

/**
 * Google Drive and Microsoft 365 are members of the Google and Microsoft API
 * families. Their researched OAuth presets name no provider, and Vercel's
 * registry does not list them, so only a catalog row can (ADR 0139).
 */
describe("the family members a researched preset alone describes", () => {
  it.each([
    ["google-drive", "Google Drive", "storage"],
    ["m365", "Microsoft 365", "productivity"],
  ])(
    "%s is a catalog row the plan takes its name from",
    (id, name, category) => {
      const row = catalogProvider(id);
      expect(row, id).toMatchObject({
        displayName: name,
        category,
        authKind: "oauth2_authorization_code",
      });
      expectPlan(id, name, category);
    },
  );
});

describe("a researched Connect preset", () => {
  it("names no provider and no category of its own", () => {
    const rows = [...presets.oauth, ...presets.api_key];
    expect(rows.length).toBeGreaterThan(100);
    const named = rows.filter((r) => "display_name" in r || "category" in r);
    expect(named.map((row) => row.service)).toEqual([]);
  });

  it("takes the catalog row's name and category", () => {
    for (const id of ["fal-ai", "higgsfield", "obsidian", "polar"]) {
      const row = catalogProvider(id);
      assert.isDefined(row, id);
      const { displayName: name, category } = row;
      expectPlan(id, name, category);
    }
  });
});

function mcpOf(plan: ConnectPlan | undefined) {
  const method = plan?.methods.find((row) => row.kind === "mcp");
  return method?.mcp.status === "ok" ? method.mcp : null;
}

describe("MCP page rules come from spec/connectors/connect-presets.json", () => {
  it("gives Linear an MCP-only primary page with read selected and no configurable authentication", () => {
    const plan = connectPlan("linear");
    expect(plan?.primaryMethod).toBe("mcp");
    const mcp = mcpOf(plan);
    expect(mcp?.defaultScopes).toEqual(["read"]);
    expect(mcp?.configurable).toBe(false);
  });

  it("names only services with a published MCP method and scopes it advertises", () => {
    expect(presets.mcp.length).toBeGreaterThan(0);
    for (const { service, default_scopes = [] } of presets.mcp) {
      const mcp = mcpOf(connectPlan(service));
      assert.isNotNull(mcp, service);
      for (const scope of default_scopes)
        expect(mcp.scopes, service).toContain(scope);
    }
  });

  it("leaves every plan without a rule on the generic defaults", () => {
    const ruled = new Set(presets.mcp.map((rule) => rule.service));
    for (const plan of connectPlans().filter((row) => !ruled.has(row.id))) {
      const mcp = mcpOf(plan);
      expect(plan.primaryMethod, plan.id).toBeUndefined();
      expect(mcp?.defaultScopes, plan.id).toBeUndefined();
      expect(mcp?.configurable, plan.id).toBeUndefined();
    }
  });
});

/**
 * Higgsfield's own contract (docs.higgsfield.ai, read 2026-10-31):
 * - authentication.md and openapi.json: a key ID and a key secret, sent as
 *   `Authorization: Key {key_id}:{key_secret}`;
 * - api-reference/requests/get-request-status.md and concepts/errors.md: the
 *   one documented read is `GET /requests/{request_id}/status`, answering 401
 *   for missing or invalid credentials and 404 for a request the account does
 *   not hold;
 * - authentication.md: "Do not call the API directly from browser or mobile
 *   application code."
 */
const credentials = { api_key: "key-id-1", key_secret: "key-secret-1" };

const target = () => nativeApiTarget("higgsfield", {});
function preset() {
  const method = connectPlan("higgsfield")?.methods.find(
    (entry) => entry.kind === "api-key",
  );
  if (method?.kind !== "api-key" || !method.preset)
    throw new Error("Higgsfield has no API-key contract");
  return method.preset;
}

describe("Higgsfield's API-key contract", () => {
  it("asks for the key ID and the key secret and sends them as one Key credential", () => {
    expect(preset().additionalCredentials.map((field) => field.name)).toEqual([
      "key_secret",
    ]);
    const headers = nativeApiHeaders(target(), credentials);
    expect(headers.get("authorization")).toBe("Key key-id-1:key-secret-1");
  });

  it("proves the pair by reading a request status no account holds", () => {
    const request = nativeApiVerificationRequest(target(), credentials);
    expect(request.method).toBe("GET");
    expect(String(request.url)).toBe(
      "https://api.higgsfield.ai/requests/00000000-0000-0000-0000-000000000000/status",
    );
    expect(request.body).toBeUndefined();
    // 404: the credentials were accepted and the request is not theirs.
    expect(request.validStatuses).toEqual([404]);
  });

  it("offers Tailscale or provider approval when this site is blocked", () => {
    expect(nativeBrowserApiPolicy("higgsfield")).toMatchObject({
      available: true,
      reason: null,
      advice: expect.stringContaining(
        "Try your Tailscale connection or ask the provider to allow requests from this site.",
      ),
      evidenceUrls: ["https://docs.higgsfield.ai/docs/authentication.md"],
    });
  });
});

describe("a status that proves a credential", () => {
  function parse(validStatuses: number[], reads = {}) {
    return ProviderVerificationSchema.safeParse({
      method: "GET",
      url: "https://api.example.com/requests/x/status",
      accountField: null,

      ...reads,
      validStatuses,
    });
  }

  it("is a client error the provider documents, and nothing is read from its body", () => {
    expect(parse([404]).success).toBe(true);
    for (const status of [200, 500, 401.5]) {
      expect(parse([status]).success, String(status)).toBe(false);
    }
    for (const reads of [
      { accountField: "id" },
      { requiredFields: ["id"] },
      { success: [{ field: "ok", equals: true }] },
    ]) {
      expect(parse([404], reads).success, JSON.stringify(reads)).toBe(false);
    }
  });

  it("is never a status that refuses a credential", () => {
    // `valid_statuses` in connect-presets.json is copied here unchanged.
    for (const status of [401, 403, 407, 429]) {
      const parsed = parse([404, status]);
      expect(parsed.success, String(status)).toBe(false);
      expect(parsed.error?.issues.map((issue) => issue.message)).toContain(
        "401, 403, 407 and 429 refuse a credential; none of them proves one",
      );
    }
  });
});
