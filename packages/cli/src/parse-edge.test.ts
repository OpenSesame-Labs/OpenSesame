import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionFileSchema, helpText, parseArgs } from "./parse.js";
import { parsePasswordReset } from "./password-reset-parse.js";

// These examples have no quoted arguments. Give each parser a fresh argv.
const argv = (line: string) => line.trim().split(/\s+/);
const parse = (line: string) => parseArgs(argv(line));
const issuer = "http://127.0.0.1:8788";

const localHost = "http://127.0.0.1:8787";
const poll = "claim poll clm_1";
const claimEnv = "OPENSESAME_CLAIM_TOKEN";
const hostEnv = "OPENSESAME_HOST_API";

beforeEach(() => {
  vi.stubEnv(claimEnv, undefined);
  vi.stubEnv(hostEnv, undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

function match(line: string, expected: Partial<ReturnType<typeof parse>>) {
  expect(parse(line)).toMatchObject(expected);
}

describe("parseArgs — help and unknown commands", () => {
  it("defaults to help with no arguments", () => {
    expect(parseArgs([])).toEqual({ name: "help" });
  });

  it("treats --help and -h as help", () => {
    for (const flag of ["--help", "-h", "help"])
      expect(parse(flag)).toEqual({ name: "help" });
  });

  it.each([
    ["login", "--device", "--help"],
    ["host", "discover", "-h"],
    ["session", "invoke", "--help"],
    ["vault", "new", "--help"],
    ["password-reset", "--help"],
    ["run", "--help", "--", "child"],
    ["lease", "approve", "--help"],
  ])("resolves help before dispatching %s", (...argv) => {
    const expected = { name: "help", topic: argv[0] };
    expect(parseArgs(argv)).toEqual(expected);
    expect(parseArgs(["help", ...argv])).toEqual(expected);
  });

  it("ignores a global option value that looks like a command", () => {
    expect(parseArgs(["--client-id", "login", "logout", "--help"])).toEqual({
      name: "help",
      topic: "logout",
    });
  });

  it("leaves child options after the separator intact", () => {
    const args = ["--", "child", "--help", "-h", "--api", "--json"];
    expect(parseArgs(["run", ...args])).toMatchObject({
      name: "parity",
      verb: "run",
      args,
      flags: { json: false },
    });
  });

  it.each([
    ["login", "--deivce"],
    ["logout", "--dry-run"],
    ["agent", "init", "--anonymous", "--nmae"],
    ["project", "create", "--temporary", "--nmae"],
    ["host", "health", "--hots"],
    ["auth", "status", "extra"],
    ["whoami", "--token=private"],
  ])("rejects stray arguments to %s without echoing values", (...argv) => {
    expect(() => parseArgs(argv)).toThrow(
      /does not take .*opensesame-id .* --help/,
    );
    expect(() => parseArgs(argv)).not.toThrow(/private/);
  });

  it.each([
    ["vault", "export", "--out"],
    ["vault", "sync", "--pair"],
    ["host", "health", "--host"],
    ["login", "--issuer"],
    ["project", "create", "--name"],
    ["claim", "poll", "--token"],
  ])("rejects missing option values for %s", (...argv) => {
    expect(() => parseArgs(argv)).toThrow("requires a value");
    expect(() => parseArgs([...argv, "--other"])).toThrow("requires a value");
  });

  it("rejects an unknown command with its name in the message", () => {
    expect(() => parseArgs(["frobnicate"])).toThrow(
      /Unknown command: frobnicate/,
    );
  });

  it("rejects a known group with an unknown subcommand", () => {
    // "auth" without "status" falls through to the unknown-command error.
    expect(() => parseArgs(["auth"])).toThrow(/Unknown command: auth/);
    expect(() => parseArgs(["host", "restart"])).toThrow(/Unknown command/);
  });
});

describe("parseArgs — version", () => {
  it("accepts --version, -v, and version", () => {
    const flags = { json: false };
    for (const flag of ["--version", "-v", "version"])
      expect(parse(flag)).toEqual({ name: "version", flags });
  });
});

describe("parseArgs — global flags", () => {
  it("parses --api and --client-id", () => {
    const api = "https://api.example.test";
    const clientId = "my-client";
    const cmd = parse(`whoami --api ${api} --client-id ${clientId}`);
    expect(cmd).toEqual({
      name: "whoami",
      flags: { json: false, api, clientId },
    });
  });

  it("rejects a malformed --issuer URL", () => {
    expect(() => parseArgs(["whoami", "--issuer", "not a url"])).toThrow();
  });

  it("rejects a malformed --api URL", () => {
    expect(() => parseArgs(["whoami", "--api", ":::"])).toThrow();
  });
});

describe("parseArgs — login modes", () => {
  it("defaults to auto mode and auto QR", () => {
    match("login", { name: "login", mode: "auto", qrPreference: "auto" });
  });
  it.each([
    ["treats --no-browser as device mode", "--no-browser", "device"],
    ["treats --guest as an alias for --anonymous", "--guest", "anonymous"],
    ["lets --anonymous win over --device", "--device --anonymous", "anonymous"],
  ] as const)("%s", (_title, flags, mode) => {
    match(`login ${flags}`, { name: "login", mode });
  });
  it("lets --no-qr win over --qr", () => {
    match("login --qr --no-qr", { qrPreference: "off" });
  });
});

describe("parseArgs — project create", () => {
  it("takes the project name positionally", () => {
    match("project create my-proj", {
      name: "project-create",
      temporary: false,
      projectName: "my-proj",
    });
  });

  it("defaults the project name when none is given", () => {
    match("project create --temporary", { projectName: "tmp-project" });
  });
});

describe("parseArgs — claim poll", () => {
  const fromEnv = "osc_clm_env";
  it("takes the claim id from --id", () => {
    match("claim poll --id clm_9 --token osc_clm_x", {
      claimId: "clm_9",
      claimToken: "osc_clm_x",
    });
  });
  it("requires a claim id", () => {
    expect(() => parse("claim poll")).toThrow(/claim id/);
  });
  it("reads the claim token from OPENSESAME_CLAIM_TOKEN", () => {
    vi.stubEnv(claimEnv, fromEnv);
    match(poll, { claimToken: fromEnv });
  });
  it("prefers --token over the environment", () => {
    vi.stubEnv(claimEnv, fromEnv);
    match(`${poll} --token osc_clm_flag`, { claimToken: "osc_clm_flag" });
  });
  it("takes the claim token positionally as a last resort", () => {
    match(`${poll} osc_clm_pos`, {
      claimId: "clm_1",
      claimToken: "osc_clm_pos",
    });
  });
});

describe("parseArgs — agent init", () => {
  it("takes the display name positionally", () => {
    match("agent init robo", {
      name: "agent-init",
      anonymous: false,
      displayName: "robo",
    });
  });

  it("defaults the display name", () => {
    match("agent init --anonymous", { displayName: "anonymous-agent" });
  });
});

describe("parseArgs — host commands", () => {
  const configured = "http://127.0.0.1:9999";
  it("defaults the host URL to the local gateway", () => {
    match("host health", { name: "host-health", hostUrl: localHost });
    match("host discover", { name: "host-discover", hostUrl: localHost });
  });
  it("reads the host URL from OPENSESAME_HOST_API", () => {
    vi.stubEnv(hostEnv, configured);
    for (const verb of ["health", "discover"])
      match(`host ${verb}`, { hostUrl: configured });
  });
  it("prefers --host over the environment", () => {
    vi.stubEnv(hostEnv, configured);
    match(`host discover --host ${localHost}`, { hostUrl: localHost });
  });
});

describe("parseArgs", () => {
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
    match(`host health --host ${localHost}`, {
      name: "host-health",
      hostUrl: localHost,
    });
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
