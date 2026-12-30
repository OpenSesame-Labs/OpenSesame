import { describe, expect, it } from "vitest";
import { loadConfig } from "../config.js";

const env = { OPENSESAME_ENV: "test", OPENSESAME_ALLOW_DEV_DEFAULTS: "1" };
const pages = ["http://127.0.0.1:5180", "http://localhost:5180"];
const pwa = ["http://127.0.0.1:5176", "http://localhost:5176"];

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
