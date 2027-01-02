import { describe, expect, it } from "vitest";

import { GUIDE_LANG_HEADER, GUIDE_LIMITS } from "./ast.js";
import {
  GUIDE_PARSE_ERROR_CODES,
  type GuideParseErrorCode,
  guideParseErrorMessage,
} from "./errors.js";
import { type GuideParseResult, parseGuide } from "./parse.js";

const GOAL_LINE = 'goal "connection.create"';

function source(...lines: readonly string[]): string {
  return [GUIDE_LANG_HEADER, GOAL_LINE, ...lines].join("\n");
}

const { maxInstructions, maxMessageChars } = GUIDE_LIMITS;

function repeatedSteps(length: number) {
  return source(...Array.from({ length }, () => 'say "x"'));
}

function longMessage(length: number) {
  return source(`say "${"a".repeat(length)}"`);
}

function routeWait(timeout: number | string) {
  return source(`wait route "/connections" timeout=${timeout}`);
}

function codesOf(result: GuideParseResult): readonly GuideParseErrorCode[] {
  return result.ok ? [] : result.errors.map((error) => error.code);
}

function expectRejected(text: string, code: GuideParseErrorCode): void {
  const result = parseGuide(text);
  expect(result.ok).toBe(false);
  expect(codesOf(result)).toContain(code);
  expect(Object.hasOwn(result, "program")).toBe(false);
}

describe("parseGuide structure", () => {
  const target = "nav.connections";
  const waitTarget = { kind: "wait", subject: "target", target };

  it("parses the header, the goal and an adaptive trajectory", () => {
    const result = parseGuide(
      source(
        'say "Connections is where a provider connection is added."',
        'focus "nav.connections" "Open Connections to begin." side=right',
        'wait target "nav.connections" event=activate timeout=30000',
      ),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.program.version).toBe(1);
    expect(result.program.goal).toBe("connection.create");
    expect(result.program.instructions).toEqual([
      {
        kind: "say",
        message: "Connections is where a provider connection is added.",
      },
      {
        kind: "focus",
        target: "nav.connections",
        message: "Open Connections to begin.",
        side: "right",
      },
      { ...waitTarget, event: "activate", timeoutMs: 30000 },
    ]);
  });

  it("keeps the goal out of the instruction list", () => {
    const result = parseGuide(source("pause"));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.program.instructions).toEqual([{ kind: "pause" }]);
  });

  it("ignores blank lines and tolerates CRLF endings", () => {
    const result = parseGuide(
      `${GUIDE_LANG_HEADER}\r\n\r\n${GOAL_LINE}\r\n\r\nsay "hello"\r\n`,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.program.instructions).toEqual([
      { kind: "say", message: "hello" },
    ]);
  });

  it("accepts every wait subject", () => {
    const result = parseGuide(
      source(
        'wait target "nav.connections" event=appear timeout=250',
        'wait route "/connections" timeout=60000',
        'wait state "vault.unlocked" is=false timeout=1000',
      ),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.program.instructions).toEqual([
      { ...waitTarget, event: "appear", timeoutMs: 250 },
      {
        kind: "wait",
        subject: "route",
        route: "/connections",
        timeoutMs: 60000,
      },
      {
        kind: "wait",
        subject: "state",
        predicate: "vault.unlocked",
        expected: false,
        timeoutMs: 1000,
      },
    ]);
  });

  it("accepts the budgets at their limits", () => {
    expect(parseGuide(repeatedSteps(maxInstructions)).ok).toBe(true);
    expect(parseGuide(longMessage(maxMessageChars)).ok).toBe(true);

    const blanks = Array.from({ length: GUIDE_LIMITS.maxLines - 3 }, () => "");
    expect(parseGuide(source(...blanks, "end")).ok).toBe(true);
  });
});

describe("parseGuide diagnostics", () => {
  const focus = 'focus "nav.connections" "m"';
  const reachable = {
    empty_program: "\n   \n",
    missing_version_header: `${GOAL_LINE}\nsay "hi"`,
    unsupported_version: `guide/2\n${GOAL_LINE}`,
    duplicate_version_header: source(GUIDE_LANG_HEADER),
    missing_goal: `${GUIDE_LANG_HEADER}\nsay "hi"`,
    duplicate_goal: source('goal "connection.delete"'),
    goal_not_first: `${GUIDE_LANG_HEADER}\nsay "hi"\n${GOAL_LINE}`,
    unknown_instruction: source('click "#login"'),
    malformed_arguments: source('focus "nav.connections"'),
    unknown_named_argument: source(`${focus} event=activate`),
    duplicate_named_argument: source(`${focus} side=top side=left`),
    unterminated_string: source('say "abc'),
    invalid_string_escape: source('say "a\\qb"'),
    invalid_identifier: source('focus "#button-13" "x"'),
    invalid_route: source('navigate "javascript:alert(1)"'),
    invalid_side: source(`${focus} side=up`),
    invalid_wait_subject: source('wait thing "nav.connections" timeout=1000'),
    invalid_wait_event: source(
      'wait target "nav.connections" event=click timeout=1000',
    ),
    invalid_boolean: source('wait state "vault.unlocked" is=yes timeout=1000'),
    timeout_not_an_integer: routeWait("soon"),
    timeout_out_of_range: routeWait(0),
    message_too_long: longMessage(maxMessageChars + 1),
    program_too_large: longMessage(9216),
    too_many_instructions: repeatedSteps(maxInstructions + 1),
    too_many_lines: repeatedSteps(GUIDE_LIMITS.maxLines - 1),
    forbidden_character: source('say "a\u202Eb"'),
    instruction_after_terminal: source("end", 'say "after"'),
    trailing_content: source("end extra"),
  } satisfies Record<GuideParseErrorCode, string>;

  it.each(GUIDE_PARSE_ERROR_CODES)("reports %s", (code) => {
    expectRejected(reachable[code], code);
  });

  it("has a case proving every declared error code is reachable", () => {
    const codes = [...GUIDE_PARSE_ERROR_CODES].sort();
    expect(Object.keys(reachable).sort()).toEqual(codes);
  });

  it("reports the line and column of the offending token", () => {
    const result = parseGuide(source('focus "#button-13" "x"'));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors[0]).toEqual({
      code: "invalid_identifier",
      line: 3,
      column: 7,
      message: guideParseErrorMessage("invalid_identifier"),
    });
  });

  it("never echoes the offending payload into a diagnostic", () => {
    const result = parseGuide(source('focus "<script>alert(1)</script>" "x"'));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    for (const error of result.errors) {
      expect(error.message).not.toContain("script");
      expect(error.message).toBe(guideParseErrorMessage(error.code));
    }
  });
});

describe("parseGuide refuses everything outside the grammar", () => {
  it.each([
    'click "#x"',
    'eval "fetch(1)"',
    'type "nav.connections" "secret"',
    'submit "form.login"',
    'execute-tool "vault.reveal"',
    'selector "#password"',
  ])("rejects the directive in %j", (line) => {
    expectRejected(source(line), "unknown_instruction");
  });

  it.each([
    "javascript:alert(1)",
    "https://evil.example",
    "//evil.example",
    "../../etc",
    "/connections?next=https://evil.example",
    "data:text/html,<script>alert(1)</script>",
  ])("rejects navigating to %s", (route) => {
    expectRejected(
      source(`navigate ${JSON.stringify(route)}`),
      "invalid_route",
    );
  });

  it.each([
    "#button-13",
    "div > span",
    "//*[@id='x']",
    "body:nth-child(2)",
    "[data-test=x]",
  ])("rejects the target %s", (target) => {
    expectRejected(
      source(`focus ${JSON.stringify(target)} "x"`),
      "invalid_identifier",
    );
  });

  it("requires a timeout on every wait", () => {
    for (const line of [
      'wait target "nav.connections" event=activate',
      'wait route "/connections"',
      'wait state "vault.unlocked" is=true',
    ])
      expectRejected(source(line), "malformed_arguments");
  });

  it("rejects timeouts outside the permitted window", () => {
    const { minTimeoutMs, maxTimeoutMs } = GUIDE_LIMITS;
    for (const timeout of [0, 999999, minTimeoutMs - 1, maxTimeoutMs + 1]) {
      expectRejected(routeWait(timeout), "timeout_out_of_range");
    }
  });

  it("rejects a program that outgrows any budget", () => {
    expectRejected(repeatedSteps(9), "too_many_instructions");
    expectRejected(longMessage(501), "message_too_long");
    expectRejected(longMessage(9216), "program_too_large");
    expectRejected(repeatedSteps(31), "too_many_lines");
  });

  it("rejects a repeated header, a repeated goal and a displaced goal", () => {
    expectRejected(source(GUIDE_LANG_HEADER), "duplicate_version_header");
    expectRejected(source('goal "connection.delete"'), "duplicate_goal");
    expectRejected(
      `${GUIDE_LANG_HEADER}\nsay "hi"\n${GOAL_LINE}`,
      "goal_not_first",
    );
  });

  it("rejects anything after a terminal instruction", () => {
    expectRejected(source("end", 'say "after"'), "instruction_after_terminal");
    expectRejected(source("pause", "end"), "instruction_after_terminal");
  });
});

describe("parseGuide never yields a runnable prefix", () => {
  it("returns no program when a later line is not in the grammar", () => {
    const text = source(
      'say "Connections is where a provider connection is added."',
      'focus "nav.connections" "Open Connections." side=right',
      'click "#x"',
    );
    const result = parseGuide(text);
    expect(result.ok).toBe(false);
    expect(Object.hasOwn(result, "program")).toBe(false);
    expect(codesOf(result)).toEqual(["unknown_instruction"]);
  });

  it("returns no program when the valid prefix is long and the tail is not", () => {
    const result = parseGuide(
      source(
        'say "one"',
        'say "two"',
        'say "three"',
        'navigate "javascript:alert(1)"',
        "end",
      ),
    );
    expect(result.ok).toBe(false);
    expect(Object.hasOwn(result, "program")).toBe(false);
  });
});

describe("parseGuide text handling", () => {
  it("round-trips astral-plane text in a message", () => {
    const message = "Open the 🚀 panel, then the 𝄞 tab";
    const result = parseGuide(source(`say ${JSON.stringify(message)}`));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.program.instructions).toEqual([{ kind: "say", message }]);
  });

  it("accepts an escaped astral code point as a surrogate pair", () => {
    const result = parseGuide(source('say "\\ud83d\\ude80"'));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.program.instructions).toEqual([
      { kind: "say", message: "🚀" },
    ]);
  });

  it("rejects a raw lone surrogate", () => {
    expectRejected(source('say "a\ud800b"'), "forbidden_character");
    expectRejected(source('say "a\udc00b"'), "forbidden_character");
  });

  it("rejects an escaped lone surrogate", () => {
    expectRejected(source('say "a\\ud800b"'), "invalid_string_escape");
    expectRejected(source('say "a\\udc00b"'), "invalid_string_escape");
    expectRejected(source('say "\\ud800\\ud800"'), "invalid_string_escape");
  });

  it("rejects a bidi override in a message", () => {
    expectRejected(source('say "click \u202Ehere"'), "forbidden_character");
    expectRejected(source('say "click \\u202ehere"'), "forbidden_character");
  });

  it("rejects a zero-width space in a message", () => {
    expectRejected(source('say "va\u200Bult"'), "forbidden_character");
    expectRejected(source('say "va\\u200bult"'), "forbidden_character");
  });

  it("rejects a NUL in a message", () => {
    expectRejected(source('say "a\\u0000b"'), "forbidden_character");
  });

  it("counts message length in code points, not UTF-16 units", () => {
    const emoji = "🚀".repeat(GUIDE_LIMITS.maxMessageChars);
    const result = parseGuide(source(`say ${JSON.stringify(emoji)}`));
    expect(result.ok).toBe(true);
    expectRejected(
      source(`say ${JSON.stringify(`${emoji}🚀`)}`),
      "message_too_long",
    );
  });
});

describe("parseGuide treats markup as prose", () => {
  const payloads: readonly string[] = [
    "<img src=x onerror=alert(1)>",
    "<script>alert(1)</script>",
    "javascript:alert(1)",
    "${constructor.constructor('alert(1)')()}",
    "</div><iframe src=//evil.example>",
  ];

  for (const payload of payloads) {
    it(`keeps ${payload} as inert text in a say`, () => {
      const result = parseGuide(source(`say ${JSON.stringify(payload)}`));
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.program.instructions).toEqual([
        { kind: "say", message: payload },
      ]);
    });

    it(`keeps ${payload} as inert text in a focus message`, () => {
      const result = parseGuide(
        source(`focus "nav.connections" ${JSON.stringify(payload)}`),
      );
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.program.instructions).toEqual([
        {
          kind: "focus",
          target: "nav.connections",
          message: payload,
          side: null,
        },
      ]);
    });
  }

  it("never lets markup in a message become a directive", () => {
    const result = parseGuide(
      source('say "<script>navigate \\"https://evil.example\\"</script>"'),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.program.instructions.length).toBe(1);
    const [instruction] = result.program.instructions;
    expect(instruction?.kind).toBe("say");
  });
});
