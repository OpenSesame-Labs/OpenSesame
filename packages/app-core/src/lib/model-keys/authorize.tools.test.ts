import type { BoundaryObject, BoundaryValue } from "@opensesame/os-domain";
import { describe, expect, it } from "vitest";
import { ready } from "./harness.fixtures.test-support.js";
import { expectRefused } from "./harness.test-support.js";
import {
  ANTHROPIC_CASE,
  type Case,
  GEMINI_CASE,
  OPENAI_CASE,
  SCHEMA,
  inspect,
  refusalOf,
} from "./tools.test-support.js";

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
      expect(() => inspect(c, c.body({ tools: c.wrap(c.tool) }))).not.toThrow();
      expect(() =>
        inspect(
          c,
          c.body({ tools: c.wrap(c.tool), [c.choiceField]: c.choice }),
        ),
      ).not.toThrow();
      expect(() => inspect(c, c.body({ tools: [] }))).not.toThrow();
    });

    for (const [label, priced] of Object.entries(c.priced)) {
      it(`refuses ${label}, a tool the provider runs and bills for`, () => {
        const refused = refusalOf(() =>
          inspect(c, c.body({ tools: c.wrap(priced) })),
        );
        expect({ error: refused.error, reason: refused.reason }).toEqual({
          error: "insufficient_scope",
          reason: "body.tool",
        });
      });

      it(`refuses ${label} beside a function tool`, () => {
        expectInvalid(c, { tools: [...c.wrap(c.tool), ...c.wrap(priced)] });
      });
    }

    it("refuses a key inside a tool that the protocol does not define", () => {
      for (const extra of [
        { cache_control: { type: "ephemeral" } },
        { web_search: {} },
      ]) {
        expectInvalid(c, { tools: c.wrap({ ...c.tool, ...extra }) });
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
        expectInvalid(c, { tools: c.wrap(c.tool), [c.choiceField]: choice });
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
