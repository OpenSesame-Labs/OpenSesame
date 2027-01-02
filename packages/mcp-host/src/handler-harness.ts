/** Invoke registered handlers against an isolated in-memory host. */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  type BoundaryValue,
  isFunction,
  isString,
  overlapCast,
} from "@opensesame/os-domain";
import { afterEach, assert, beforeEach, vi } from "vitest";
import { z } from "zod";
import { mockAgentHeaders } from "./agent-headers-fixture.js";
import { resetFetchForTests, setFetchForTests } from "./host-api.js";
import { setTaskContext } from "./task-context.js";
import { registerHostTools } from "./tools.js";

type ToolReturn = BoundaryValue | Promise<BoundaryValue>;
type ToolHandler = (...args: BoundaryValue[]) => ToolReturn;

const toolResultSchema = z.object({
  content: z.array(z.object({ type: z.string(), text: z.string() })),
  isError: z.boolean().optional(),
});

function makeRegistrar(): Map<string, ToolHandler> {
  const handlers = new Map<string, ToolHandler>();
  const server = {
    tool: (...args: BoundaryValue[]) => {
      const name = args[0];
      const handler = args[args.length - 1];
      if (!isString(name) || !isFunction(handler)) {
        throw new Error("invalid_test_tool_registration");
      }
      const typedHandler: ToolHandler = overlapCast(handler);
      handlers.set(name, typedHandler);
    },
  };
  const typedServer: McpServer = overlapCast(server);
  registerHostTools(typedServer);
  return handlers;
}

export function useHandlerFixture({ requireErrorFlag = false } = {}) {
  const schema = requireErrorFlag
    ? toolResultSchema.required()
    : toolResultSchema;
  let handlers: ReturnType<typeof makeRegistrar> | undefined;
  beforeEach(() => {
    setTaskContext(null);
    vi.stubEnv("OPENSESAME_HOST_API", "http://127.0.0.1:8787");
    for (const key of ["OPENSESAME_OPERATOR_TOKEN", "OPENSESAME_DAEMON_API"])
      vi.stubEnv(key, process.env[key]);
    mockAgentHeaders();
  });
  afterEach(() => {
    handlers = undefined;
    vi.restoreAllMocks();
    resetFetchForTests();
    setTaskContext(null);
    vi.unstubAllEnvs();
  });
  return async (name: string, args?: BoundaryValue) => {
    handlers ??= makeRegistrar();
    const handler = handlers.get(name);
    assert.isDefined(handler, `tool ${name} registered`);
    return schema.parse(await handler(args));
  };
}

export function mockHost(body: BoundaryValue, status = 200) {
  const calls: Array<{ url: string; body: string; headers: Headers }> = [];
  setFetchForTests(async (input, init) => {
    calls.push({
      url: String(input),
      body: String(init?.body),
      headers: new Headers(init?.headers),
    });
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  });
  return calls;
}

/** Resolve with the response callback only once the handler sends its request. */
export function holdHostRequest() {
  return new Promise<(response: Response) => void>((sent) => {
    setFetchForTests(() => new Promise<Response>(sent));
  });
}

export function rejectHost(message = "ECONNREFUSED") {
  setFetchForTests(async () => {
    throw new Error(message);
  });
}
