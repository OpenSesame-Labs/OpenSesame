import { type JsonObject, overlapCast } from "@opensesame/os-domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type ModelContextApi, detectModelContext } from "./detect.js";
import * as webmcp from "./index.js";
import { createWebMcpRegistrar, listRegisteredTools } from "./registrar.js";

/**
 * The package's exported surface is a security boundary: a caller that can
 * discover WebMCP tools must not, by that fact, be able to run one. These
 * assertions fail the moment an execution pass-through is added, which is the
 * only enforcement an in-page tutorial agent can rely on — it consumes this
 * barrel and nothing else.
 */
describe("package surface", () => {
  const exported = Object.keys(webmcp).sort();

  it("exports exactly the detection, fence, registration and discovery entry points", () => {
    expect(exported).toEqual([
      "AgentPayloadRefused",
      "REDACTED",
      "createWebMcpRegistrar",
      "detectModelContext",
      "fenceForAgent",
      "forAgent",
      "listRegisteredTools",
      "liveWebMcpToolNames",
      "looksLikeCredential",
      "scrubLocalSecrets",
      "toolDisposition",
    ]);
  });

  it("exports no generic tool-execution function", () => {
    expect(exported).not.toContain("executeTool");
    expect(
      exported.filter((name) => /execute|invoke|call|run/i.test(name)),
    ).toEqual([]);
  });

  it("keeps executeTool unreachable when the browser implements it", async () => {
    const executed: string[] = [];
    const api: ModelContextApi = {
      source: "document",
      getTools: () => [{ name: "opensesame_status", description: "status" }],
      executeTool: (name) => {
        executed.push(name);
        return null;
      },
    };
    const summaries = await listRegisteredTools(api);
    expect(summaries.map((summary) => summary.name)).toEqual([
      "opensesame_status",
    ]);
    for (const summary of summaries) {
      expect(Object.keys(summary).sort()).toEqual([
        "description",
        "inputSchema",
        "name",
      ]);
    }
    expect(executed).toEqual([]);
  });

  it("gives the registrar no surface beyond register", () => {
    const registrar = createWebMcpRegistrar(null, { appId: "pages" });
    expect(Object.keys(registrar)).toEqual(["register"]);
  });
});

describe("listRegisteredTools", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // SAFETY: simulate the draft browser API, which returns opaque thenables.
  function asyncTools(load: () => Promise<JsonObject[]>): ModelContextApi {
    return { getTools: () => overlapCast(load()) };
  }

  const status = { name: "opensesame_status", description: "status" };
  const summary = { ...status, inputSchema: {} };

  function platformApi(executed: string[]): ModelContextApi {
    return {
      source: "document",
      getTools: () => [
        {
          name: "opensesame_status",
          description: "status",
          inputSchema: { type: "object" },
          execute: () => ({ ok: true }),
        },
        { name: "opensesame_health" },
        { name: 7 },
        "not-a-tool",
        null,
      ],
      executeTool: (name: string, args: JsonObject) => {
        executed.push(name);
        return args;
      },
    };
  }

  it("returns metadata for every tool the browser reports", async () => {
    const executed: string[] = [];
    const summaries = await listRegisteredTools(platformApi(executed));
    expect(summaries).toEqual([
      {
        name: "opensesame_status",
        description: "status",
        inputSchema: { type: "object" },
      },
      { name: "opensesame_health", description: "", inputSchema: {} },
    ]);
    expect(summaries[0]).not.toHaveProperty("execute");
    expect(executed).toEqual([]);
  });

  it("returns an empty list without an api or without getTools", async () => {
    const unavailable: (ModelContextApi | null)[] = [
      null,
      { source: "navigator" },
      { getTools: () => "unexpected" },
      asyncTools(() => Promise.reject(new Error("not allowed"))),
    ];
    for (const api of unavailable)
      await expect(listRegisteredTools(api)).resolves.toEqual([]);
  });

  it("awaits the promise the current draft's getTools answers with", async () => {
    const api: ModelContextApi = {
      source: "document",
      ...asyncTools(() => Promise.resolve([{ ...status }])),
    };
    await expect(listRegisteredTools(api)).resolves.toEqual([summary]);
  });

  it("reads through a detected document.modelContext", async () => {
    vi.stubGlobal("document", {
      modelContext: {
        tools: [{ ...status }],
        getTools() {
          return this.tools;
        },
      },
    });
    await expect(listRegisteredTools(detectModelContext())).resolves.toEqual([
      summary,
    ]);
  });
});
