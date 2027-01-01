import {
  type BoundaryValue,
  type JsonObject,
  overlapCast,
} from "@opensesame/os-domain";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  type ModelContextApi,
  type WebMcpToolDescriptor,
  detectModelContext,
} from "./detect.js";
import {
  type WebMcpRegistrationFailure,
  type WebMcpToolSpec,
  createWebMcpRegistrar,
  liveWebMcpToolNames,
  toolDisposition,
} from "./registrar.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A promise crosses the browser boundary as an opaque value; type it so. */
function settled<T>(value: Promise<T>): BoundaryValue {
  // SAFETY: the registrar treats every return from the browser as opaque and
  // detects a thenable structurally; the cast only names that contract.
  const boundary: BoundaryValue = overlapCast(value);
  return boundary;
}

function spec(overrides: Partial<WebMcpToolSpec> = {}): WebMcpToolSpec {
  return {
    name: "opensesame_status",
    description: "status",
    inputSchema: { type: "object", properties: {} },
    execute: () => ({ ok: true }),
    ...overrides,
  };
}

function capture(...specs: WebMcpToolSpec[]) {
  const registered: WebMcpToolDescriptor[] = [];
  const api: ModelContextApi = {
    registerTool: (tool) => void registered.push(tool),
  };
  const unregister = createWebMcpRegistrar(api, { appId: "pages" }).register(
    specs,
  );
  onTestFinished(unregister);
  return registered;
}

function toolError(text: string) {
  return { isError: true, content: [{ type: "text", text }] };
}

async function expectRefusal(payload: JsonObject) {
  const [tool] = capture(spec({ execute: () => payload }));
  if (!tool) throw new Error("registration missing");
  const result = await tool.execute({});
  expect(result).toEqual(toolError("secret_in_agent_payload"));
  return result;
}

describe("createWebMcpRegistrar and a model key (ADR 0192)", () => {
  it("refuses a result that carries a model key and never echoes it", async () => {
    const modelKey = `osk_${"A".repeat(43)}`;
    const result = await expectRefusal({ note: `issued ${modelKey}` });
    expect(JSON.stringify(result)).not.toContain(modelKey);
  });
});

describe("createWebMcpRegistrar", () => {
  it("no-ops when neither document nor navigator exposes modelContext", () => {
    vi.stubGlobal("document", {});
    vi.stubGlobal("navigator", {});
    const registrar = createWebMcpRegistrar(detectModelContext(), {
      appId: "pages",
    });
    const unregister = registrar.register([spec()]);
    expect(unregister).toBeInstanceOf(Function);
    unregister();
  });

  it("rejects names without the opensesame_ prefix even without an API", () => {
    const registrar = createWebMcpRegistrar(null, { appId: "pages" });
    expect(() => registrar.register([spec({ name: "vault_read" })])).toThrow(
      /webmcp_tool_prefix_required:pages:vault_read/,
    );
  });

  it("rejects secret-shaped names via the registry denylist", () => {
    const registrar = createWebMcpRegistrar(null, { appId: "pages" });
    expect(() =>
      registrar.register([spec({ name: "opensesame_get_secret" })]),
    ).toThrow("secret_tools_forbidden");
  });

  it("registers wrapped tools and unregisters via returned handles", async () => {
    const registered: WebMcpToolDescriptor[] = [];
    const unregistered: string[] = [];
    const api = {
      registerTool: (tool: WebMcpToolDescriptor) => {
        registered.push(tool);
        return { unregister: () => unregistered.push(tool.name) };
      },
    };
    const registrar = createWebMcpRegistrar(api, { appId: "pages" });
    const unregister = registrar.register([
      spec(),
      spec({ name: "opensesame_health", execute: () => "healthy" }),
    ]);
    expect(registered.map((tool) => tool.name)).toEqual([
      "opensesame_status",
      "opensesame_health",
    ]);

    const first = registered[0];
    const second = registered[1];
    if (!first || !second) throw new Error("registration missing");
    await expect(first.execute({})).resolves.toEqual({
      content: [{ type: "text", text: '{"ok":true}' }],
    });
    await expect(second.execute({})).resolves.toEqual({
      content: [{ type: "text", text: "healthy" }],
    });

    unregister();
    unregister();
    expect(unregistered).toEqual(["opensesame_status", "opensesame_health"]);
  });

  it("supports function-shaped unregister handles", () => {
    const calls: string[] = [];
    const api = {
      registerTool: (tool: WebMcpToolDescriptor) => () => calls.push(tool.name),
    };
    const registrar = createWebMcpRegistrar(api, { appId: "pages" });
    registrar.register([spec()])();
    expect(calls).toEqual(["opensesame_status"]);
  });

  it("falls back to provideContext and clears tools on unregister", () => {
    const provided: { tools: unknown[] | undefined }[] = [];
    const api = {
      provideContext: (context: { tools?: WebMcpToolDescriptor[] }) => {
        provided.push({ tools: context.tools });
        return undefined;
      },
    };
    const registrar = createWebMcpRegistrar(api, { appId: "pages" });
    const unregister = registrar.register([spec()]);
    expect(provided[0]?.tools).toHaveLength(1);
    unregister();
    expect(provided[1]?.tools).toHaveLength(0);
  });

  it("returns isError text without raw Error internals", async () => {
    const [first, second, third] = capture(
      spec({
        execute: () => {
          throw new Error("vault is locked\n  at secretFrame (internal)");
        },
      }),
      spec({
        name: "opensesame_health",
        execute: () => {
          throw new Error('leaks a "refresh_token" value');
        },
      }),
      spec({
        name: "opensesame_navigate",
        execute: () => {
          throw { not: "an error" };
        },
      }),
    );
    if (!first || !second || !third) throw new Error("registration missing");
    await expect(first.execute({})).resolves.toEqual(
      toolError("vault is locked"),
    );
    for (const tool of [second, third])
      await expect(tool.execute({})).resolves.toEqual(toolError("tool_failed"));
  });

  it("refuses results that still look like credentials", async () => {
    await expectRefusal({ access_token: "abc" });
  });

  it("registers through document.modelContext and detaches from it once", () => {
    const registered: string[] = [];
    const removed: string[] = [];
    const legacy: string[] = [];
    vi.stubGlobal("document", {
      modelContext: {
        registerTool(tool: WebMcpToolDescriptor) {
          registered.push(tool.name);
          return {
            unregister: () => {
              removed.push(tool.name);
            },
          };
        },
      },
    });
    vi.stubGlobal("navigator", {
      modelContext: {
        registerTool: (tool: WebMcpToolDescriptor) => legacy.push(tool.name),
      },
    });

    const unregister = createWebMcpRegistrar(detectModelContext(), {
      appId: "pages",
    }).register([spec()]);
    expect(registered).toEqual(["opensesame_status"]);
    expect(legacy).toEqual([]);
    unregister();
    unregister();
    expect(removed).toEqual(["opensesame_status"]);
  });
});

describe("toolDisposition", () => {
  it("defaults to discoverable and preserves a declared disposition", () => {
    expect(toolDisposition(spec())).toBe("discoverable");
    for (const disposition of ["tutorial_safe", "human_required"] as const)
      expect(toolDisposition(spec({ disposition }))).toBe(disposition);
  });

  it("does not change how a tool is registered", () => {
    const registered = capture(spec({ disposition: "human_required" }));
    expect(registered.map((tool) => tool.name)).toEqual(["opensesame_status"]);
  });
});

/**
 * The current draft, as a stub: `registerTool` answers with a promise, rejects
 * a name it already holds, offers no `unregisterTool`, and ends a registration
 * only when the signal it was handed aborts.
 */
function draftModelContext() {
  const tools = new Map<string, WebMcpToolDescriptor>();
  const rejected: string[] = [];
  const api: ModelContextApi = {
    source: "document",
    registerTool: (tool, options) => {
      if (tools.has(tool.name)) {
        rejected.push(tool.name);
        return settled(
          Promise.reject(
            new Error(`InvalidStateError: ${tool.name} is already registered`),
          ),
        );
      }
      tools.set(tool.name, tool);
      options?.signal.addEventListener("abort", () => {
        tools.delete(tool.name);
      });
      return settled(Promise.resolve(undefined));
    },
    getTools: () => settled(Promise.resolve([...tools.values()])),
  };
  return { api, tools, rejected };
}

describe("createWebMcpRegistrar against the current draft", () => {
  it("ends a registration through the abort signal it handed the browser", async () => {
    const draft = draftModelContext();
    const pending = new Set(["opensesame_status", "opensesame_health"]);
    const onRegistered = vi.fn<(name: string) => void>();
    const ready = new Promise<void>((resolve) => {
      onRegistered.mockImplementation((name) => {
        if (pending.delete(name) && pending.size === 0) resolve();
      });
    });
    const registrar = createWebMcpRegistrar(draft.api, {
      appId: "pages",
      onRegistered,
    });
    const unregister = registrar.register([
      spec(),
      spec({ name: "opensesame_health" }),
    ]);
    expect([...draft.tools.keys()]).toEqual([
      "opensesame_status",
      "opensesame_health",
    ]);
    await ready;
    expect(liveWebMcpToolNames()).toContain("opensesame_health");
    expect(liveWebMcpToolNames()).toContain("opensesame_status");
    unregister();
    expect(draft.tools.size).toBe(0);
    expect(liveWebMcpToolNames()).not.toContain("opensesame_status");
    expect(liveWebMcpToolNames()).not.toContain("opensesame_health");
    expect(draft.rejected).toEqual([]);
  });

  it("retires a live name before registering it again, so nothing is rejected", async () => {
    const draft = draftModelContext();
    const registrar = createWebMcpRegistrar(draft.api, { appId: "pages" });
    const failures: WebMcpRegistrationFailure[] = [];
    const again = createWebMcpRegistrar(draft.api, {
      appId: "pages",
      onFailure: (failure) => failures.push(failure),
    });
    const first = registrar.register([spec()]);
    const second = again.register([spec({ execute: () => "second" })]);
    await Promise.resolve();
    expect(draft.rejected).toEqual([]);
    expect(failures).toEqual([]);
    const held = draft.tools.get("opensesame_status");
    await expect(held?.execute({})).resolves.toEqual({
      content: [{ type: "text", text: "second" }],
    });
    // The first registration is already gone; ending it again changes nothing.
    first();
    expect(draft.tools.has("opensesame_status")).toBe(true);
    second();
    expect(draft.tools.size).toBe(0);
  });

  it("reports a rejected registration instead of leaving it unhandled", async () => {
    const draft = draftModelContext();
    // A tool the page did not register through this package, so the draft
    // holds the name and refuses ours.
    draft.tools.set("opensesame_status", {
      name: "opensesame_status",
      description: "foreign",
      inputSchema: {},
      execute: () => Promise.resolve({ content: [] }),
    });
    const failures: WebMcpRegistrationFailure[] = [];
    const registrar = createWebMcpRegistrar(draft.api, {
      appId: "pages",
      onFailure: (failure) => failures.push(failure),
    });
    const unregister = registrar.register([spec()]);
    await Promise.resolve();
    await Promise.resolve();
    expect(failures).toEqual([
      {
        name: "opensesame_status",
        reason: "InvalidStateError: opensesame_status is already registered",
      },
    ]);
    unregister();
  });

  it("reports a synchronous throw from an early build the same way", () => {
    const failures: WebMcpRegistrationFailure[] = [];
    const api: ModelContextApi = {
      registerTool: () => {
        throw new Error("Tool name must be unique\n    at registerTool");
      },
    };
    const registrar = createWebMcpRegistrar(api, {
      appId: "pages",
      onFailure: (failure) => failures.push(failure),
    });
    registrar.register([spec()])();
    expect(failures).toEqual([
      { name: "opensesame_status", reason: "Tool name must be unique" },
    ]);
  });

  it("calls an early build's unregisterTool by name", () => {
    const released: string[] = [];
    const api: ModelContextApi = {
      registerTool: () => undefined,
      unregisterTool: (name) => {
        released.push(name);
        return undefined;
      },
    };
    const registrar = createWebMcpRegistrar(api, { appId: "pages" });
    registrar.register([spec(), spec({ name: "opensesame_health" })])();
    expect(released).toEqual(["opensesame_status", "opensesame_health"]);
  });

  it("sends readOnlyHint for a tool declared read-only, and nothing otherwise", () => {
    const registered = capture(
      spec({ readOnly: true }),
      spec({ name: "opensesame_navigate" }),
    );
    expect(registered[0]?.annotations).toEqual({ readOnlyHint: true });
    expect(registered[1]).not.toHaveProperty("annotations");
  });
});
