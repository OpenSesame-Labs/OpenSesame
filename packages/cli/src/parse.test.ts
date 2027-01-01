import { describe, expect, it } from "vitest";
import { SessionFileSchema, helpText, parseArgs } from "./parse.js";
import { parsePasswordReset } from "./password-reset-parse.js";

// These examples have no quoted arguments. Give each parser a fresh argv.
const argv = (line: string) => line.trim().split(/\s+/);
const parse = (line: string) => parseArgs(argv(line));
const issuer = "http://127.0.0.1:8788";

describe("parseArgs", () => {
  function match(line: string, expected: Partial<ReturnType<typeof parse>>) {
    expect(parse(line)).toMatchObject(expected);
  }
  it("parses login --device --json", () => {
    expect(parse("login --device --json")).toEqual({
      name: "login",
      mode: "device",
      qrPreference: "auto",
      flags: { json: true },
    });
  });
  it("parses login --device --qr and --no-qr", () => {
    match("login --device --qr", { name: "login", qrPreference: "on" });
    match("login --device --no-qr", { name: "login", qrPreference: "off" });
  });
  it("parses login --loopback", () => {
    match("login --loopback", { name: "login", mode: "loopback" });
  });
  it("parses auth status", () => {
    expect(parse("auth status").name).toBe("auth-status");
  });
  it("parses project create --temporary", () => {
    const create = "project create --temporary --name demo";
    const flags = { json: false, issuer };
    match(`${create} --issuer ${issuer}`, {
      name: "project-create",
      temporary: true,
      projectName: "demo",
      flags,
    });
  });

  const poll = "claim poll clm_1";
  const withoutToken = () => expect(() => parse(poll)).toThrow(/claim token/);
  it("parses claim poll and agent init --anonymous", () => {
    const claim = `${poll} --token osc_clm_abc`;
    match(claim, {
      name: "claim-poll",
      claimId: "clm_1",
      claimToken: "osc_clm_abc",
    });
    withoutToken();
    const init = "agent init --anonymous --name bot";
    match(init, {
      name: "agent-init",
      anonymous: true,
      displayName: "bot",
    });
  });
  it("refuses to poll a claim without its token", withoutToken);
  it("parses host health", () => {
    const hostUrl = "http://127.0.0.1:8787";
    match(`host health --host ${hostUrl}`, { name: "host-health", hostUrl });
  });
  it("help text documents bin name", () => {
    expect(helpText()).toContain("opensesame-id");
    expect(helpText()).toContain("opensesame-identity");
    expect(helpText()).toContain("host health");
  });
});

describe("SessionFileSchema", () => {
  it("accepts session without printing secrets in schema", () => {
    const session = { accessToken: "at", issuer, clientId: "opensesame-cli" };
    expect(SessionFileSchema.parse(session).accessToken).toBe("at");
  });
});

describe("password reset grammar", () => {
  const reset = (line: string) =>
    parsePasswordReset(argv(line), { json: false });
  const config = "--config reset.json";
  const base = `configure ${config} --origin https://accounts.example.test`;
  const recipe = "--recipe recipe.json --transport cdp";
  const configure = `${base} --item item-1 ${recipe} --runtime runtime.mjs
    --runtime-resource https://runtime.example.test --model decision-model
    --model-base-url https://model.example.test/v1 --model-key-env RESET_MODEL_KEY
    --browser /opt/user/agent-browser`;

  it("parses non-secret configuration and all run actions", () => {
    expect(reset(configure)).toMatchObject({
      name: "password-reset",
      action: "configure",
      transport: "cdp",
      modelKeyEnv: "RESET_MODEL_KEY",
    });
    for (const action of ["run", "resume", "reconcile"]) {
      const cmd = reset(`${action} ${config} --run-id run-1`);
      expect(cmd).toMatchObject({ action, runId: "run-1" });
    }
  });
  it("parses an explicit sandbox provider and refuses unknown providers", () => {
    const bundled = `${base} ${recipe} --runtime bundled:local`;
    const providers = ["local", "boat", "cloudflare", "vercel", "wasm-relay"];
    for (const provider of providers) {
      const cmd = reset(`${bundled} --provider ${provider}`);
      expect(cmd).toMatchObject({ provider });
    }
    expect(reset(bundled).provider).toBeUndefined();
    expect(() => reset(`${bundled} --provider docker`)).toThrow("--provider");
  });
  it("refuses incomplete configure, unknown options and missing resume ids", () => {
    expect(() => reset(`configure ${config}`)).toThrow("missing");
    const extra = "--grants grants.json";
    expect(() => reset(extra)).toThrow("requires configure");
    expect(() => reset(`${configure} ${extra}`)).toThrow("--grants");
    expect(() => reset(`resume ${config}`)).toThrow("--run-id");
  });
});
