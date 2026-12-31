import { readFileSync } from "node:fs";
import { MemoryRepositories } from "@opensesame/database";
import { overlapCast } from "@opensesame/os-domain";
import { describe, expect, it } from "vitest";
import { assertSecureConfig, loadConfig } from "../config.js";
import { resolveControlPlaneConfig } from "../create-app-options.js";
import {
  deploymentExposure,
  resolveDeploymentMode,
  secureServiceEndpoint,
} from "../deployment-mode.js";
import { hostApiEndpoint } from "../routes/organizations.js";

const env = { OPENSESAME_ENV: "test", OPENSESAME_ALLOW_DEV_DEFAULTS: "1" };

describe("deployment security boundary", () => {
  const cases: Array<{
    name: string;
    opensesame_env: string | null;
    node_env: string | null;
    allow_dev_defaults: string | null;
    exposure: "local_only" | "networked";
    expected: string | null;
    production_safeguards: boolean;
  }> = overlapCast(
    JSON.parse(
      readFileSync(
        new URL(
          "../../../../spec/conformance/deployment-mode-cases.json",
          import.meta.url,
        ),
        "utf8",
      ),
    ),
  );
  it.each(cases)("matches the Rust deployment truth table: $name", (entry) => {
    const env: NodeJS.ProcessEnv = {};
    if (entry.opensesame_env !== null)
      env.OPENSESAME_ENV = entry.opensesame_env;
    if (entry.node_env !== null) env.NODE_ENV = entry.node_env;
    if (entry.allow_dev_defaults !== null)
      env.OPENSESAME_ALLOW_DEV_DEFAULTS = entry.allow_dev_defaults;
    if (entry.expected === null)
      expect(() => resolveDeploymentMode(env, entry.exposure)).toThrow();
    else
      expect(resolveDeploymentMode(env, entry.exposure)).toMatchObject({
        mode: entry.expected,
        productionSafeguards: entry.production_safeguards,
      });
  });
  it.each(["", " ", "prod", "Production", "stage"])(
    "refuses ambiguous mode %j",
    (value) => {
      expect(() =>
        resolveDeploymentMode({ OPENSESAME_ENV: value }, "local_only"),
      ).toThrow();
      expect(() =>
        resolveDeploymentMode({ NODE_ENV: value }, "local_only"),
      ).toThrow();
    },
  );
  it("does not derive development authority from test-runner detection", () => {
    expect(() =>
      resolveDeploymentMode({ VITEST: "true" }, "local_only"),
    ).toThrow();
    expect(() =>
      resolveDeploymentMode(
        { OPENSESAME_ENV: "development", NODE_ENV: "production" },
        "local_only",
      ),
    ).toThrow(/conflicts/);
    expect(
      resolveDeploymentMode(
        { OPENSESAME_ALLOW_DEV_DEFAULTS: "1" },
        "local_only",
      ).mode,
    ).toBe("development");
    expect(() =>
      resolveDeploymentMode(
        { OPENSESAME_ALLOW_DEV_DEFAULTS: "1" },
        "networked",
      ),
    ).toThrow();
  });
  it("requires production safeguards for networked development", () => {
    expect(
      resolveDeploymentMode({ OPENSESAME_ENV: "development" }, "networked")
        .productionSafeguards,
    ).toBe(true);
    expect(deploymentExposure("127.0.0.1", ["https://identity.example"])).toBe(
      "networked",
    );
    expect(deploymentExposure("0.0.0.0", ["http://127.0.0.1:8788"])).toBe(
      "networked",
    );
  });
  it("has no implicit server trust or shared development credential", () => {
    const first = loadConfig(env);
    const second = loadConfig(env);
    expect(first.corsOrigins).toEqual([]);
    expect(first.trustedUpstreamIssuers).toEqual([]);
    expect(first.operatorToken).toBe("");
    expect(first.mappingResolveToken).toBe("");
    expect(first.claimPepper).not.toBe(second.claimPepper);
  });
  it("rejects production without a durable database before composition", () => {
    const config = loadConfig({
      OPENSESAME_ENV: "production",
      OPENSESAME_PUBLIC_URL: "https://identity.example",
      OPENSESAME_ISSUER: "https://identity.example",
      OPENSESAME_HOST_API: "https://host.example",
      OPENSESAME_CLAIM_PEPPER: "x".repeat(32),
      OPENSESAME_OPERATOR_TOKEN: "operator-test",
      OPENSESAME_MAPPING_RESOLVE_TOKEN: "mapping-test",
    });
    expect(() => assertSecureConfig(config, {})).toThrow(/DATABASE_URL/);
  });
});

describe("credential-bearing service transport", () => {
  it.each([
    "http://host.example",
    "https://user:secret@host.example",
    "https://host.example/?token=secret",
    "https://host.example/#secret",
    "ftp://host.example",
    "http://localhost.attacker.example",
  ])("refuses unsafe endpoint %s", (url) => {
    expect(() => secureServiceEndpoint(url)).toThrow();
    expect(hostApiEndpoint(url, "api/v1/device/approve")).toBeUndefined();
  });

  it.each([
    "http://127.0.0.1:8787",
    "http://[::1]:8787",
    "http://localhost:8787",
  ])("permits plaintext only outside production at %s", (url) => {
    expect(secureServiceEndpoint(url).href).toBe(`${url}/`);
    expect(() => secureServiceEndpoint(url, true)).toThrow("requires HTTPS");
  });

  it("preserves an operator-configured HTTPS base path", () => {
    expect(
      hostApiEndpoint("https://host.example/tenant", "api/v1/device/approve")
        ?.href,
    ).toBe("https://host.example/tenant/api/v1/device/approve");
  });
});

function loopback(port: number) {
  return ["127.0.0.1", "localhost"].map((host) => `http://${host}:${port}`);
}
const pages = loopback(5180);
const pwa = loopback(5176);

const fromPages = { ...env, OPENSESAME_CORS_ORIGINS: pages.join(",") };

describe("Pages CORS defaults", () => {
  it("trusts no Pages or loopback origin implicitly", () => {
    expect(loadConfig(env).corsOrigins).toEqual([]);
  });

  it("keeps only explicitly configured origins", () => {
    expect(loadConfig(fromPages).corsOrigins).toEqual(pages);
  });
});

describe("PWA CORS defaults", () => {
  it("allows explicitly configured loopback origins for the client PWA", () => {
    const fromPwa = { ...env, OPENSESAME_CORS_ORIGINS: pwa.join(",") };
    expect(loadConfig(fromPwa).corsOrigins).toEqual(pwa);
  });
});

// Ceremonies moved to Pages in ADR 0140. A link destination grants no access.
describe("Ceremony CORS", () => {
  it("allows the configured Pages origin, and only it", () => {
    const retired = { OPENSESAME_CLIENT_APP_URL: "http://localhost:5181/" };
    expect(loadConfig({ ...fromPages, ...retired }).corsOrigins).toEqual(pages);
  });

  it("trusts neither the retired ceremonies port nor the console origin", () => {
    const config = loadConfig({
      ...fromPages,
      OPENSESAME_CONSOLE_ORIGIN: "http://127.0.0.1:5173",
      OPENSESAME_CLIENT_APP_URL: "http://localhost:5180/",
    });
    expect(config.corsOrigins).toEqual(pages);
    expect(config.clientAppUrl).toBe("http://localhost:5180/");
  });
});

const localProduction = {
  OPENSESAME_ENV: "production",
  NODE_ENV: "production",
  OPENSESAME_PUBLIC_URL: "https://localhost:8788",
  OPENSESAME_HOST_API: "https://localhost:8787",
  OPENSESAME_CLAIM_PEPPER: "local-test-pepper-at-least-32-characters",
  OPENSESAME_OPERATOR_TOKEN: "local-test-operator",
  OPENSESAME_MAPPING_RESOLVE_TOKEN: "local-test-mapping",
  DATABASE_URL: "postgres://test@127.0.0.1/unused-config-only",
};

const localTest = {
  ...localProduction,
  OPENSESAME_ENV: "test",
  NODE_ENV: "test",
};

describe("production safeguards survive programmatic config overrides", () => {
  it("cannot downgrade declared loopback production", () => {
    const config = resolveControlPlaneConfig(
      { config: { isProduction: false } },
      localProduction,
    );
    expect(config.isProduction).toBe(true);
  });
  it.each([
    ["DATABASE_URL", /DATABASE_URL/],
    ["OPENSESAME_OPERATOR_TOKEN", /OPENSESAME_OPERATOR_TOKEN/],
    ["OPENSESAME_MAPPING_RESOLVE_TOKEN", /OPENSESAME_MAPPING_RESOLVE_TOKEN/],
  ])("still requires %s when a caller requests a downgrade", (name, error) => {
    expect(() =>
      resolveControlPlaneConfig(
        { config: { isProduction: false } },
        { ...localProduction, [String(name)]: undefined },
      ),
    ).toThrow(error);
  });
  it("does not let the downgraded flag admit injected memory stores", () => {
    expect(() =>
      resolveControlPlaneConfig(
        { config: { isProduction: false }, repos: new MemoryRepositories() },
        localProduction,
      ),
    ).toThrow(
      "Production security stores must be constructed from DATABASE_URL",
    );
  });
  it("enforces final networked overrides even for explicitly local test mode", () => {
    const config = resolveControlPlaneConfig(
      {
        config: {
          isProduction: false,
          publicUrl: "https://identity.example",
          issuer: "https://identity.example",
        },
      },
      localTest,
    );
    expect(config.isProduction).toBe(true);
  });
  it("preserves safe local test overrides and explicit stronger safeguards", () => {
    expect(
      resolveControlPlaneConfig(
        { config: { isProduction: false, port: 9876 } },
        localTest,
      ),
    ).toMatchObject({ isProduction: false, port: 9876 });
    expect(
      resolveControlPlaneConfig({ config: { isProduction: true } }, localTest)
        .isProduction,
    ).toBe(true);
  });
});
