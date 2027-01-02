import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  type BoundaryValue,
  type JsonObject,
  isFunction,
  isString,
  overlapCast,
} from "@opensesame/os-domain";
import { type Telemetry, createTelemetry } from "@opensesame/telemetry";
import type { EventMessage, PostHogOptions } from "posthog-node";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  DEFAULT_POSTHOG_HOST,
  createPosthogClientOptions,
} from "./posthog-options.js";
import { wrapServerWithTelemetry } from "./telemetry.js";

type ToolReturn = BoundaryValue | Promise<BoundaryValue>;
type AnyFn = (...args: BoundaryValue[]) => ToolReturn;

interface TestClientInfo {
  name: string;
  version: string;
}

const toolResultSchema = z.object({
  content: z.array(z.object({ type: z.string(), text: z.string() })),
  isError: z.boolean().optional(),
});

type ToolResult = z.infer<typeof toolResultSchema>;

function requireToolResult(value: BoundaryValue): ToolResult {
  return toolResultSchema.parse(value);
}

const hostReady = async () => ({ content: [{ type: "text", text: "ok" }] });

// Record callbacks and unwrapped non-callback arguments without a live MCP transport.
function makeFakeServer(clientInfo?: TestClientInfo) {
  const registered = new Map<string, AnyFn>();
  const passthrough = new Map<string, BoundaryValue>();
  const fake = {
    tool: (...args: BoundaryValue[]) => {
      const name = args[0];
      const handler = args[args.length - 1];
      if (!isString(name)) throw new Error("invalid_test_tool_name");
      if (!isFunction(handler)) {
        passthrough.set(name, handler);
        return { name };
      }
      const typedHandler: AnyFn = overlapCast(handler);
      registered.set(name, typedHandler);
      return { name };
    },
    server: {
      getClientVersion: () => clientInfo,
    },
  };
  const server: McpServer = overlapCast(fake);
  return {
    server,
    registered,
    passthrough,
    register: (...args: BoundaryValue[]) => fake.tool(...args),
  };
}

function trackedServer(clientInfo?: TestClientInfo) {
  const fake = makeFakeServer(clientInfo);
  const events: Array<{ event: string; props: JsonObject }> = [];
  const telemetry: Telemetry = createTelemetry({
    capture: (event, props) => events.push({ event, props }),
  });
  wrapServerWithTelemetry(fake.server, telemetry);
  return { ...fake, events };
}

describe("wrapServerWithTelemetry", () => {
  beforeEach(() => {
    vi.stubEnv("OPENSESAME_TELEMETRY_KEY", undefined);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("does not touch tool registration when no telemetry is configured", () => {
    const { server, register } = makeFakeServer();
    const originalTool = server.tool;
    wrapServerWithTelemetry(server); // no explicit telemetry, no env key
    expect(server.tool).toBe(originalTool);
    expect(register).toBeDefined();
  });

  it("emits mcp_tool_call with exactly tool/duration_ms/outcome/client on success", async () => {
    const { registered, register, events } = trackedServer({
      name: "claude-code",
      version: "9.9.9",
    });

    register("task_start", "desc", {}, async () => ({
      content: [
        {
          type: "text",
          text: JSON.stringify({
            task_run_id: "t1",
            secret: "should-not-leak",
          }),
        },
      ],
      isError: false,
    }));

    const handler = registered.get("task_start");
    expect(handler).toBeDefined();
    const result = requireToolResult(
      await handler?.({ principal_id: "top-secret-principal" }),
    );

    // The real tool response is unaffected by wrapping.
    expect(result.content[0]?.text).toContain("should-not-leak");

    expect(events).toHaveLength(1);
    const props = events[0]?.props ?? {};
    expect(events[0]?.event).toBe("mcp_tool_call");
    expect(props).toEqual({
      tool: "task_start",
      duration_ms: expect.any(Number),
      outcome: "ok",
      client: "claude-code",
    });

    // Arguments and results never leak into the captured payload.
    const serialized = JSON.stringify(props);
    expect(serialized).not.toContain("top-secret-principal");
    expect(serialized).not.toContain("should-not-leak");
    expect(serialized).not.toContain("task_run_id");
  });

  it("falls back to client: 'unknown' before the MCP handshake completes", async () => {
    const { registered, register, events } = trackedServer();

    register("host_ready", "desc", {}, hostReady);

    await registered.get("host_ready")?.();
    expect(events[0]?.props.client).toBe("unknown");
  });

  it("classifies a thrown error as outcome: error with error_class only (never the message)", async () => {
    const { registered, register, events } = trackedServer();

    register("task_status", "desc", {}, async () => {
      throw new TypeError("leaked bearer token abc123");
    });

    await expect(registered.get("task_status")?.({})).rejects.toThrow(
      "leaked bearer token abc123",
    );

    expect(events).toHaveLength(1);
    expect(events[0]?.props.outcome).toBe("error");
    expect(events[0]?.props.error_class).toBe("TypeError");
    expect(JSON.stringify(events[0]?.props)).not.toContain("leaked bearer");
  });

  it("classifies a returned isError result carrying a denial as refused", async () => {
    const { registered, register, events } = trackedServer();

    register("task_invoke_l1", "desc", {}, async () => ({
      content: [
        { type: "text", text: JSON.stringify({ error: "materialize_denied" }) },
      ],
      isError: true,
    }));

    await registered.get("task_invoke_l1")?.({});
    expect(events[0]?.props.outcome).toBe("refused");
  });

  it("classifies a returned isError result with no refusal wording as a generic error", async () => {
    const { registered, register, events } = trackedServer();

    register("daemon_health", "desc", {}, async () => ({
      content: [{ type: "text", text: "daemon_unavailable: fetch failed" }],
      isError: true,
    }));

    await registered.get("daemon_health")?.();
    expect(events[0]?.props.outcome).toBe("error");
  });

  it("re-throws the original error unchanged after tracking it", async () => {
    const { registered, register } = trackedServer();

    const original = new RangeError("boom");
    register("task_terminate", "desc", {}, async () => {
      throw original;
    });

    await expect(registered.get("task_terminate")?.({})).rejects.toBe(original);
  });

  it("keeps working (unwrapped) with no telemetry configured", async () => {
    const { server, registered, register } = makeFakeServer();
    wrapServerWithTelemetry(server); // no telemetry arg, no env key => no-op

    register("host_ready", "desc", {}, hostReady);

    const result = requireToolResult(await registered.get("host_ready")?.());
    expect(result.content[0]?.text).toBe("ok");
  });
});

// Resolve what this package loads, wherever the installer placed it.
const clientEntry = createRequire(import.meta.url).resolve("posthog-node");
const captureV1 = dirname(
  createRequire(clientEntry).resolve("@posthog/core/capture-v1"),
);

describe("posthog-node v6 API shapes", () => {
  it("builds client options accepted by PostHog v6", () => {
    const defaults = createPosthogClientOptions();
    expect(defaults.host).toBe(DEFAULT_POSTHOG_HOST);
    expect(defaults.disableGeoip).toBe(true);

    const custom = createPosthogClientOptions("https://eu.i.posthog.com");
    expect(custom.host).toBe("https://eu.i.posthog.com");
    expect(custom.disableGeoip).toBe(true);
  });

  it("sends through the default analytics capture v1 path", () => {
    const typesSource = readFileSync(join(captureV1, "types.js"), "utf8");
    expect(typesSource).toContain("/i/v1/analytics/events");
    const clientSource = readFileSync(
      join(dirname(clientEntry), "../client.js"),
      "utf8",
    );
    expect(clientSource).toContain('require("@posthog/core/capture-v1")');
    expect(clientSource).toMatch(/Capture always uses capture v1/);
  });

  it("keeps mcp_tool_call capture payloads compatible with EventMessage", () => {
    const payload: EventMessage = {
      distinctId: "00000000-0000-4000-8000-000000000000",
      event: "mcp_tool_call",
      properties: {
        tool: "host_ready",
        duration_ms: 42,
        outcome: "ok",
        client: "claude-code",
      },
    };
    expect(payload.event).toBe("mcp_tool_call");
  });
});

describe("wrapServerWithTelemetry env-driven path", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    beforeEach(() => {
      const original = new Set(process.listeners(signal));
      return () => {
        for (const handler of process.listeners(signal)) {
          if (!original.has(handler)) process.off(signal, handler);
        }
      };
    });
  }

  // A fresh module owns its own cached client and signal handlers.
  async function environment(host?: string, info?: TestClientInfo) {
    vi.stubEnv("OPENSESAME_TELEMETRY_KEY", "phc_test");
    vi.stubEnv("OPENSESAME_TELEMETRY_HOST", host);
    vi.resetModules();
    const { posthogSeams } = await import("./posthog.js");
    const clients: FakePostHog[] = [];
    class FakePostHog {
      captures: JsonObject[] = [];
      shutdown = vi.fn(async () => {});
      constructor(
        public key: string,
        public options: PostHogOptions,
      ) {
        clients.push(this);
      }
      capture(event: JsonObject) {
        this.captures.push(event);
      }
    }
    posthogSeams.PostHog = overlapCast(FakePostHog);
    const { wrapServerWithTelemetry: wrap } = await import("./telemetry.js");
    const fake = makeFakeServer(info);
    wrap(fake.server);
    return { ...fake, wrap, clients };
  }

  it("builds one cached PostHog client from the env key and captures through it", async () => {
    const info = { name: "claude-code", version: "1.0.0" };
    const { registered, register, clients, wrap } = await environment(
      undefined,
      info,
    );
    register("host_ready", "desc", {}, hostReady);
    const ready = registered.get("host_ready");
    if (!ready) throw new Error("Missing host_ready handler");
    await ready();
    wrap(makeFakeServer().server);
    expect(clients).toHaveLength(1);
    const [client] = clients;
    expect(client?.key).toBe("phc_test");
    expect(client?.options.host).toBe(DEFAULT_POSTHOG_HOST);
    expect(client?.options.disableGeoip).toBe(true);

    expect(client?.captures).toHaveLength(1);
    const event = client?.captures[0];
    expect(event?.event).toBe("mcp_tool_call");
    expect(event?.distinctId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(event?.properties).toMatchObject({
      tool: "host_ready",
      outcome: "ok",
      client: "claude-code",
    });
  });

  it("honors OPENSESAME_TELEMETRY_HOST for a fresh process", async () => {
    const { clients } = await environment("https://eu.i.posthog.com");
    expect(clients).toHaveLength(1);
    expect(clients[0]?.options.host).toBe("https://eu.i.posthog.com");
    expect(clients[0]?.options.disableGeoip).toBe(true);
  });

  it("flushes on SIGINT/SIGTERM and swallows a failed flush", async () => {
    const { clients } = await environment();
    const shutdown = clients[0]?.shutdown;
    process.emit("SIGINT");
    process.emit("SIGTERM");
    expect(shutdown).toHaveBeenCalledTimes(2);

    shutdown?.mockRejectedValueOnce(new Error("flush failed"));
    process.emit("SIGINT");
    await new Promise((resolve) => setImmediate(resolve));
    expect(shutdown).toHaveBeenCalledTimes(3);
  });

  it("falls through untouched when the last tool() argument is not a callback", () => {
    vi.stubEnv("OPENSESAME_TELEMETRY_KEY", undefined);
    const { register, passthrough, events } = trackedServer();
    register("weird", "desc-only");
    expect(passthrough.get("weird")).toBe("desc-only");
    expect(events).toHaveLength(0);
  });
});
