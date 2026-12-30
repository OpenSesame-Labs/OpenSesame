import type { BoundaryObject, BoundaryValue } from "@opensesame/os-domain";
import { describe, expect, it } from "vitest";
import { ModelKeyRefusal } from "./errors.js";
import { ready } from "./harness.fixtures.test-support.js";
import { ANTHROPIC, GEMINI, expectRefused } from "./harness.test-support.js";
import { type CallProtocol, inspectCall } from "./protocols.js";

/** Tools are priced by the provider outside the tokens a budget counts (ADR 0192 §6). */
const SCHEMA = {
  type: "object",
  properties: { city: { type: "string" } },
};

type Case = Readonly<{
  protocol: CallProtocol;
  baseUrl: string;
  path: string;
  /** A body that is in policy, with `extra` fields added to it. */
  body: (extra: BoundaryObject) => BoundaryObject;
  /** A client-side function tool, the only kind a key may carry. */
  tool: BoundaryObject;
  /** Tools a provider runs and bills for, each of which must be refused. */
  priced: Readonly<Record<string, BoundaryObject>>;
  /** A way to choose a tool that names nothing but a function. */
  choice: BoundaryObject;
  choiceField: string;
  /** Choices that name a tool a provider runs. */
  pricedChoices: readonly BoundaryObject[];
}>;

const OPENAI_CASE: Case = {
  protocol: "openai_chat",
  baseUrl: "https://api.openai.com/v1",
  path: "/chat/completions",
  body: (extra) => ({
    model: "gpt-4o",
    messages: [{ role: "user", content: "hi" }],
    max_tokens: 100,
    ...extra,
  }),
  tool: {
    type: "function",
    function: { name: "weather", description: "Weather", parameters: SCHEMA },
  },
  priced: {
    web_search_preview: { type: "web_search_preview" },
    file_search: { type: "file_search", vector_store_ids: ["vs_1"] },
    code_interpreter: { type: "code_interpreter", container: { type: "auto" } },
    computer_use_preview: { type: "computer_use_preview" },
    image_generation: { type: "image_generation" },
    mcp: { type: "mcp", server_url: "https://example.test/mcp" },
  },
  choice: { type: "function", function: { name: "weather" } },
  choiceField: "tool_choice",
  pricedChoices: [
    { type: "web_search_preview" },
    { type: "allowed_tools", allowed_tools: { mode: "auto", tools: [] } },
    { type: "function", function: { name: "weather" }, extra: true },
  ],
};

const ANTHROPIC_CASE: Case = {
  protocol: "anthropic_messages",
  baseUrl: ANTHROPIC.baseUrl,
  path: "/messages",
  body: (extra) => ({
    model: "claude-sonnet-4",
    max_tokens: 100,
    messages: [{ role: "user", content: "hi" }],
    ...extra,
  }),
  tool: { name: "weather", description: "Weather", input_schema: SCHEMA },
  priced: {
    web_search: { type: "web_search_20250305", name: "web_search" },
    code_execution: { type: "code_execution_20250522", name: "code_execution" },
    computer: { type: "computer_20250124", name: "computer" },
    bash: { type: "bash_20250124", name: "bash" },
    text_editor: { type: "text_editor_20250124", name: "str_replace_editor" },
    web_fetch: { type: "web_fetch_20250910", name: "web_fetch" },
  },
  choice: { type: "tool", name: "weather" },
  choiceField: "tool_choice",
  pricedChoices: [
    { type: "web_search_20250305", name: "web_search" },
    { type: "tool", name: "weather", extra: true },
    { type: "auto", disable_parallel_tool_use: "yes" },
  ],
};

const GEMINI_CASE: Case = {
  protocol: "gemini_generate_content",
  baseUrl: GEMINI.baseUrl,
  path: "/models/gemini-2.5-flash:generateContent",
  body: (extra) => ({
    contents: [{ parts: [{ text: "hi" }] }],
    generationConfig: { maxOutputTokens: 100 },
    ...extra,
  }),
  tool: {
    function_declarations: [
      { name: "weather", description: "Weather", parameters: SCHEMA },
    ],
  },
  priced: {
    google_search: { google_search: {} },
    google_search_retrieval: { google_search_retrieval: {} },
    googleSearch: { googleSearch: {} },
    code_execution: { code_execution: {} },
    codeExecution: { codeExecution: {} },
    url_context: { url_context: {} },
    google_maps: { google_maps: {} },
    mixed: {
      function_declarations: [{ name: "weather" }],
      google_search: {},
    },
  },
  choice: { function_calling_config: { mode: "ANY" } },
  choiceField: "toolConfig",
  pricedChoices: [
    { retrievalConfig: { latLng: { latitude: 1, longitude: 2 } } },
    { function_calling_config: { mode: "ANY", extra: true } },
    { function_calling_config: { mode: "GOOGLE_SEARCH" } },
  ],
};

function inspect(c: Case, body: BoundaryObject) {
  return inspectCall({
    protocol: c.protocol,
    baseUrl: c.baseUrl,
    operation: "invoke",
    method: "POST",
    path: c.path,
    body,
  });
}

function refusalOf(work: () => void): ModelKeyRefusal {
  try {
    work();
  } catch (thrown) {
    if (thrown instanceof ModelKeyRefusal) return thrown;
    throw thrown;
  }
  throw new Error("expected a refusal");
}

function expectInvalid(c: Case, fields: BoundaryObject) {
  expect(
    refusalOf(() => inspect(c, c.body(fields))).reason,
    JSON.stringify(fields),
  ).toBe("body.tool");
}

function checkChoices(
  c: Case,
  allowed: BoundaryValue[],
  refused: BoundaryValue[],
) {
  const fields = (choice: BoundaryValue) => ({
    tools: [c.tool],
    [c.choiceField]: choice,
  });
  for (const choice of allowed)
    expect(() => inspect(c, c.body(fields(choice)))).not.toThrow();
  for (const choice of refused) expectInvalid(c, fields(choice));
}

describe.each([OPENAI_CASE, ANTHROPIC_CASE, GEMINI_CASE])(
  "tools on $protocol",
  (c) => {
    it("carries a plain function tool and chooses among them", () => {
      expect(() => inspect(c, c.body({ tools: [c.tool] }))).not.toThrow();
      expect(() =>
        inspect(c, c.body({ tools: [c.tool], [c.choiceField]: c.choice })),
      ).not.toThrow();
      expect(() => inspect(c, c.body({ tools: [] }))).not.toThrow();
    });

    for (const [label, priced] of Object.entries(c.priced)) {
      it(`refuses ${label}, a tool the provider runs and bills for`, () => {
        const refused = refusalOf(() =>
          inspect(c, c.body({ tools: [priced] })),
        );
        expect({ error: refused.error, reason: refused.reason }).toEqual({
          error: "insufficient_scope",
          reason: "body.tool",
        });
      });

      it(`refuses ${label} beside a function tool`, () => {
        expectInvalid(c, { tools: [c.tool, priced] });
      });
    }

    it("refuses a key inside a tool that the protocol does not define", () => {
      for (const extra of [
        { cache_control: { type: "ephemeral" } },
        { web_search: {} },
      ]) {
        expectInvalid(c, { tools: [{ ...c.tool, ...extra }] });
      }
    });

    it("refuses tools that are not a list of objects", () => {
      for (const tools of [
        {},
        "web_search",
        7,
        [null],
        ["web_search"],
        [[]],
        [{}],
      ])
        expectInvalid(c, { tools });
    });

    for (const choice of c.pricedChoices) {
      it(`refuses a ${c.choiceField} that names ${JSON.stringify(choice)}`, () => {
        expectInvalid(c, { tools: [c.tool], [c.choiceField]: choice });
      });
    }
  },
);

describe("a tool the last hop refuses reaches nobody", () => {
  it("is refused by the broker before anything is reserved", async () => {
    const { h, signer, token } = await ready();
    await expectRefused(
      h.call(token, signer, {
        body: h.chat({ tools: [{ type: "web_search_preview" }] }),
      }),
      "insufficient_scope",
      "body.tool",
    );
    expect(h.broker.list()[0]?.remaining).toMatchObject({
      requests: 100,
      input_tokens: 100_000,
      output_tokens: 50_000,
    });
    await expect(
      h.call(token, signer, {
        body: h.chat({
          tools: [
            { type: "function", function: { name: "weather", parameters: {} } },
          ],
        }),
      }),
    ).resolves.toBeDefined();
  });
});

describe("tools on openai_chat, field by field", () => {
  const c = OPENAI_CASE;
  const fn = (inner: BoundaryObject) => ({ type: "function", function: inner });

  it("wants a function with a name, and nothing it does not define", () => {
    for (const tool of [
      fn({}),
      fn({ name: 7 }),
      fn({ name: "" }),
      fn({ name: "x", parameters: [] }),
      fn({ name: "x", description: 3 }),
      fn({ name: "x", extra: 1 }),
      { type: "function" },
      { type: "function", function: "weather" },
      { type: "custom", custom: { name: "x" } },
      { function: { name: "x" } },
      { ...fn({ name: "x" }), strict: true },
    ])
      expectInvalid(c, { tools: [tool] });
    expect(() =>
      inspect(c, c.body({ tools: [fn({ name: "x" })] })),
    ).not.toThrow();
  });

  it("accepts the string choices and refuses any other string", () => {
    checkChoices(c, ["none", "auto", "required"], ["web_search"]);
  });
});

describe("tools on anthropic_messages, field by field", () => {
  const c = ANTHROPIC_CASE;

  it("wants a name and an input schema, and a type of custom or none", () => {
    for (const tool of [
      { name: "x" },
      { input_schema: SCHEMA },
      { name: 7, input_schema: SCHEMA },
      { name: "x", input_schema: [] },
      { name: "x", input_schema: "{}" },
      { name: "x", input_schema: SCHEMA, description: 3 },
      { name: "x", input_schema: SCHEMA, type: "web_search_20250305" },
      { name: "x", input_schema: SCHEMA, type: 7 },
    ])
      expectInvalid(c, { tools: [tool] });
    for (const tool of [
      { name: "x", input_schema: SCHEMA },
      { name: "x", input_schema: SCHEMA, type: "custom" },
    ])
      expect(() => inspect(c, c.body({ tools: [tool] }))).not.toThrow();
  });

  it("accepts the four choice types and refuses any other", () => {
    checkChoices(
      c,
      [
        { type: "auto" },
        { type: "any", disable_parallel_tool_use: true },
        { type: "none" },
        { type: "tool", name: "x" },
      ],
      [
        "auto",
        { type: "tool" },
        { type: "auto", name: "x" },
        { type: "bash_20250124" },
      ],
    );
  });
});

describe("tools on gemini_generate_content, field by field", () => {
  const c = GEMINI_CASE;

  it("wants function declarations with a name, in either spelling", () => {
    for (const tool of [
      { function_declarations: [] },
      { functionDeclarations: [{ name: "x", parameters: SCHEMA }] },
      {
        function_declarations: [{ name: "x" }, { name: "y", description: "d" }],
      },
    ])
      expect(() => inspect(c, c.body({ tools: [tool] }))).not.toThrow();
    for (const tool of [
      { function_declarations: {} },
      { function_declarations: [{}] },
      { function_declarations: [{ name: 7 }] },
      { function_declarations: [{ name: "x", parameters: [] }] },
      { function_declarations: [{ name: "x", extra: 1 }] },
      { function_declarations: [{ name: "x", behavior: "NON_BLOCKING" }] },
      {
        function_declarations: [{ name: "x" }],
        functionDeclarations: [{ name: "y" }],
      },
    ])
      expectInvalid(c, { tools: [tool] });
  });

  it("accepts a function calling config and nothing else in a toolConfig", () => {
    checkChoices(
      c,
      [
        { function_calling_config: { mode: "AUTO" } },
        {
          functionCallingConfig: { mode: "ANY", allowedFunctionNames: ["x"] },
        },
        { function_calling_config: { mode: "NONE" } },
        {},
      ],
      [
        { function_calling_config: { allowed_function_names: [7] } },
        { function_calling_config: {}, functionCallingConfig: {} },
        { retrieval_config: { lat_lng: { latitude: 1, longitude: 2 } } },
        { function_calling_config: { mode: 7 } },
        "ANY",
      ],
    );
  });
});
