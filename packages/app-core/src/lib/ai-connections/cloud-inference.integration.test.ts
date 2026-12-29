import { once } from "node:events";
import type { ServerResponse } from "node:http";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { gcpKeyFile, installGcpKey } from "../native-gcp.test-support.js";
import { TOKEN, vertexFixture } from "./vertex-http.test-support.js";
import { inferVertexAi } from "./vertex-inference.js";
import {
  type VertexAiDraft,
  VertexAiTargetSchema,
  vertexConnectionTarget,
  vertexResourceBase,
} from "./vertex-target.js";

installGcpKey();
afterEach(() => vi.restoreAllMocks());

type Http = Awaited<ReturnType<typeof vertexFixture>>;
function question(model: string) {
  return {
    model,
    messages: [
      { role: "system" as const, content: "Stay concise." },
      { role: "user" as const, content: "Actual question." },
    ],
    maxOutputTokens: 32,
  };
}
function inference(http: Http, draft: VertexAiDraft) {
  onTestFinished(http.close);
  const onText = vi.fn();
  const { port, records } = http;
  const input = question(draft.model);
  const run = (
    change: Partial<VertexAiDraft> = {},
    notify?: (text: string) => void,
  ) =>
    inferVertexAi(
      { ...draft, ...change },
      input,
      port,
      port.assertCurrent,
      notify,
    );
  async function refuse(mode: string) {
    http.setMode(mode);
    await expect(run({}, onText)).rejects.toThrow();
    expect(onText).not.toHaveBeenCalled();
  }
  async function withdraw(mode: string, count = 1) {
    const held = new Promise<ServerResponse>((resolve) =>
      http.setMode(mode, resolve),
    );
    const rejected = expect(run({}, onText)).rejects.toThrow();
    const closed = once(await held, "close");
    expect(records).toHaveLength(count);
    expect(records.at(-1)?.ended).toBe(false);
    http.abort.abort();
    await rejected;
    await closed;
    expect(records.at(-1)).toMatchObject({ closed: true, ended: false });
    expect(onText).not.toHaveBeenCalled();
  }
  return { run, records, input, onText, refuse, withdraw };
}
function vertexDraft(
  credential: "service-account" | "access-token" = "service-account",
): VertexAiDraft {
  return {
    providerId: "google-vertex",
    name: "Vertex",
    family: "gemini_generate_content",
    baseUrl: "https://us-central1-aiplatform.googleapis.com/v1",
    model: "gemini-2.5-flash",
    authentication: "api-key",
    apiKey: credential === "service-account" ? gcpKeyFile() : TOKEN,
    tokenParameter: "max_tokens",
    vertex: { project: "my-project-123", location: "us-central1", credential },
  };
}
async function vertex(credential?: VertexAiDraft["vertex"]["credential"]) {
  const http = await vertexFixture();
  const draft = vertexDraft(credential);
  return {
    ...inference(http, draft),
    draft,
    faults: http.faults,
  };
}
it.each(["service-account", "access-token"] as const)(
  "uses actual %s auth and exact finite Vertex protocol",
  async (credential) => {
    const fixture = await vertex(credential);
    const { draft: configured, onText, input } = fixture;
    await expect(fixture.run({}, onText)).resolves.toEqual({
      providerId: "google-vertex",
      model: input.model,
      answer: "Exact Vertex answer.",
    });
    expect(fixture.records).toHaveLength(
      credential === "service-account" ? 2 : 1,
    );
    if (credential === "service-account")
      expect(fixture.records[0]).toMatchObject({
        path: "/token",
        authenticated: true,
        ended: true,
      });
    const call = fixture.records.at(-1);
    expect(call).toMatchObject({
      path: "/v1/projects/my-project-123/locations/us-central1/publishers/google/models/gemini-2.5-flash:generateContent",
      authenticated: true,
      ended: true,
    });
    expect(JSON.parse(call?.body ?? "null")).toEqual({
      contents: [{ role: "user", parts: [{ text: "Actual question." }] }],
      systemInstruction: { parts: [{ text: "Stay concise." }] },
      generationConfig: { maxOutputTokens: 32 },
    });
    expect(call?.body).not.toContain(configured.apiKey);
    expect(onText).toHaveBeenCalledExactlyOnceWith("Exact Vertex answer.");
    expect(fixture.faults).toEqual([]);
  },
);
it("uses same public target for global native and explicitly configured BYO mount", async () => {
  const { run, records } = await vertex("access-token");
  const global = vertexDraft("access-token");
  global.vertex.location = "global";
  global.baseUrl = vertexResourceBase(global.vertex);
  await run(global);
  expect(records[0]?.path).toContain("/locations/global/");
  await run({
    providerId: "byo-ai",
    baseUrl: "http://localhost:41999/custom/vertex",
  });
  expect(records[1]?.path).toBe(
    "/custom/vertex/projects/my-project-123/locations/us-central1/publishers/google/models/gemini-2.5-flash:generateContent",
  );
});
it.each(["unauthorized", "malformed", "echo"])(
  "does not publish a result after actual %s provider response",
  async (mode) => (await vertex()).refuse(mode),
);
it.each(["hold-token", "held"])(
  "physically closes actual %s response on original owner withdrawal",
  async (mode) =>
    (await vertex()).withdraw(mode, mode === "hold-token" ? 1 : 2),
);
it("refuses foreign provider/family/mode, unknown public fields and native endpoint mismatch before egress", async () => {
  const { run, draft, records } = await vertex();
  const { vertex: target } = draft;
  expect(
    VertexAiTargetSchema.safeParse({ ...target, accessToken: TOKEN }).success,
  ).toBe(false);
  for (const change of [
    { providerId: "openai" },
    { family: "openai_chat" as const },
    { baseUrl: "https://evil.example/v1" },
    { vertex: { ...target, project: "../secret" } },
  ])
    await expect(run(change)).rejects.toThrow();
  expect(records).toEqual([]);
  const missing = { ...draft, vertex: undefined };
  expect(() => vertexConnectionTarget(missing)).toThrow();
  expect(
    vertexConnectionTarget({ ...missing, providerId: "byo-ai" }),
  ).toBeNull();
});
