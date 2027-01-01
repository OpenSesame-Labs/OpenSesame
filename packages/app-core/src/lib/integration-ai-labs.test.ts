/**
 * The AI model provider category (ADR 0192): one catalog row each, spoken to
 * through a closed protocol, and the browser's connect plan for a row never
 * disagrees with the row it came from.
 */
import { describe, expect, it } from "vitest";
import { renderAiProviderIds } from "../../scripts/emit-connector-catalog.mjs";
import { AI_MODEL_PROVIDER_IDS } from "./ai-model-provider-ids.generated.js";
import { connectPlan } from "./connect-plan.js";
import type { Provider } from "./connections.js";
import { catalogProvider, catalogProviders } from "./connector-catalog.js";
import { getBundledProviders } from "./embedded-catalog.js";
import { LLM_PROVIDER_IDS } from "./embedded-catalog-data.js";
import { INTEGRATION_AI_LABS } from "./integration-ai-labs.js";

const idsOf = (rows: readonly { id: string }[]) => rows.map((row) => row.id);
function expectBundled(ids: readonly string[], bundle: readonly string[]) {
  const available = new Set(bundle);
  expect(ids.filter((id) => !available.has(id))).toEqual([]);
}

const modelRows = catalogProviders().filter(
  (row) => row.category === "ai_model_provider",
);
const modelIds = idsOf(modelRows);
const bundled = getBundledProviders();

describe("AI model providers in the catalog", () => {
  it("lists a catalog of their own, every row bundled and none twice", () => {
    expect(modelIds.length).toBeGreaterThanOrEqual(80);
    expect(new Set(modelIds).size).toBe(modelIds.length);
    expect([...AI_MODEL_PROVIDER_IDS]).toEqual(modelIds);
    expect(LLM_PROVIDER_IDS).toBe(AI_MODEL_PROVIDER_IDS);
    expectBundled(modelIds, idsOf(bundled));
  });

  it("keeps the generated id module in step with the catalog view", () => {
    const rendered = renderAiProviderIds();
    for (const id of modelIds) {
      expect(rendered).toContain(`  ${JSON.stringify(id)},`);
    }
    expect(rendered.match(/^ {2}"/gm)).toHaveLength(modelIds.length);
  });

  it("moves every provider that used to be a harness into the new category", () => {
    for (const id of [
      "openai",
      "anthropic",
      "cohere",
      "mistral",
      "groq",
      "perplexity",
      "together",
      "replicate",
      "huggingface",
      "gemini",
      "fireworks",
      "azure-openai",
      "aws-bedrock",
      "openrouter",
    ]) {
      expect(AI_MODEL_PROVIDER_IDS, id).toContain(id);
    }
    expect(
      catalogProviders().filter((row) => row.category === "agent_harnesses"),
    ).toEqual([]);
  });

  it("names how each row is spoken to, and only these rows do", () => {
    for (const row of catalogProviders()) {
      if (row.category !== "ai_model_provider") {
        expect(row.modelApi, row.id).toBeUndefined();
        continue;
      }
      expect(row.modelApi, row.id).toBeDefined();
      const api = row.modelApi;
      if (!api) continue;
      if (row.authKind === "configuration") {
        // the endpoint is the person's own, so the row cannot pin one
        expect(api.baseUrl, row.id).toBeUndefined();
        expect(row.egress.authorities, row.id).toEqual([]);
        continue;
      }
      const { authorities, pathPrefixes } = row.egress;
      const base = new URL(api.baseUrl ?? "");
      expect(base.protocol, row.id).toBe("https:");
      expect(api.baseUrl?.endsWith("/"), row.id).toBe(false);
      expect(authorities, row.id).toContain(base.host);
      if (pathPrefixes.length > 0) {
        expect(
          pathPrefixes.some((prefix) => `${base.pathname}/`.startsWith(prefix)),
          row.id,
        ).toBe(true);
      }
    }
  });

  it("never carries a credential, a header or a path in the row's model block", () => {
    for (const row of modelRows) {
      expect(Object.keys(row.modelApi ?? {}).sort(), row.id).toEqual(
        row.authKind === "configuration"
          ? ["protocol"]
          : ["baseUrl", "protocol"],
      );
    }
  });
});

describe("the browser's connect plan for a model row", () => {
  it("sends the key to the row's own host, in the row's own header", () => {
    let planned = 0;
    for (const row of modelRows) {
      const method = connectPlan(row.id)?.methods.find(
        (entry) => entry.kind === "api-key",
      );
      if (method?.kind !== "api-key" || !method.preset) continue;
      planned += 1;
      const hosts = new Set(row.egress.authorities);
      // A researched preset may also name a second host (Hugging Face's hub
      // verifies a token); the row's own host is always one of them.
      expect(
        method.urls.some((url) => hosts.has(new URL(url).host)),
        row.id,
      ).toBe(true);
      const verify = method.preset.verify;
      // A key is proved by a read. Where a provider offers none a page can use,
      // the check is its own free key route, or one token of chat that the
      // instructions say the provider may bill.
      if (verify?.method === "POST")
        expect(
          verify.url.endsWith("/check_api_key") ||
            (verify.url.endsWith("/chat/completions") &&
              method.preset.instructions.includes("may bill")),
          row.id,
        ).toBe(true);
      else expect(verify?.method, row.id).toBe("GET");
      expect(method.preset.auth?.kind, row.id).toBe("header");
    }
    expect(planned).toBeGreaterThanOrEqual(25);
  });
});

describe("the AI labs Settings › Integrations lists", () => {
  // ADR 0139: a target shows a subset only as a selection of catalog ids.
  const ids = idsOf(INTEGRATION_AI_LABS);
  it("names only model-provider rows of the integration catalog", () => {
    expect(
      ids.filter((id) => catalogProvider(id)?.category !== "ai_model_provider"),
    ).toEqual([]);
  });

  it("names rows the browser bundles", () => {
    expectBundled(ids, AI_MODEL_PROVIDER_IDS);
  });
});

describe("password reset integration suggestions", () => {
  function expectRuntimes(ids: readonly string[], fields: Partial<Provider>) {
    for (const id of ids) {
      const runtime = bundled.find((row) => row.id === id);
      expect(runtime, id).toMatchObject({ category: "cua_runtime", ...fields });
    }
  }

  it("shares runtime and model provider suggestions through the generated catalog", () => {
    expectRuntimes(["vercel-sandbox", "e2b", "browserbase-cdp"], {
      authKind: "configuration",
    });
    expect(AI_MODEL_PROVIDER_IDS).toEqual(
      expect.arrayContaining(["openai", "anthropic", "vercel-ai-gateway"]),
    );
  });

  const defaults = (configured: boolean) => ({
    configured,
    autoConfigurable: configured,
  });
  it("enables the anonymous Cloudflare and Vercel relays by default", () => {
    expectRuntimes(
      ["cloudflare-anonymous", "vercel-anonymous"],
      defaults(true),
    );
  });

  it("lists Boat as an optional runtime that is off until configured", () => {
    expectRuntimes(["boat"], defaults(false));
  });
});
