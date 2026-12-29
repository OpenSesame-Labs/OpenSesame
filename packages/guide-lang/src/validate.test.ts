import { describe, expect, it } from "vitest";

import { GUIDE_LANG_HEADER, type GuideProgram } from "./ast.js";
import {
  GUIDE_GOAL_INDEX,
  type GuideValidationErrorCode,
  type GuideVocabulary,
  compileGuide,
  validateGuide,
} from "./validate.js";

const vocabulary: GuideVocabulary = {
  goals: ["connection.create"],
  targets: ["nav.connections", "connection.add"],
  routes: ["/connections"],
  predicates: ["vault.unlocked"],
};

function programOf(...lines: readonly string[]): string {
  return [GUIDE_LANG_HEADER, 'goal "connection.create"', ...lines].join("\n");
}

const known: GuideProgram = {
  version: 1,
  goal: "connection.create",
  instructions: [
    { kind: "navigate", route: "/connections" },
    { kind: "scroll", target: "nav.connections" },
    {
      kind: "focus",
      target: "connection.add",
      message: "Add a connection here.",
      side: "right",
    },
    { kind: "wait", subject: "route", route: "/connections", timeoutMs: 5000 },
    {
      kind: "wait",
      subject: "state",
      predicate: "vault.unlocked",
      expected: true,
      timeoutMs: 5000,
    },
    { kind: "end" },
  ],
};

function errors(
  code: GuideValidationErrorCode,
  id: string,
  ...indices: number[]
) {
  return indices.map((index) => ({ code, index, id }));
}

function routeSteps(route: string): GuideProgram["instructions"] {
  return [
    { kind: "navigate", route },
    { kind: "wait", subject: "route", route, timeoutMs: 1000 },
  ];
}

describe("validateGuide", () => {
  it("accepts a program whose every identifier is registered", () => {
    expect(validateGuide(known, vocabulary)).toEqual({ ok: true });
  });

  function reject(
    instructions: GuideProgram["instructions"],
    expected: ReturnType<typeof errors>,
    goal = known.goal,
  ) {
    const result = validateGuide(
      { version: 1, goal, instructions },
      vocabulary,
    );
    expect(result).toEqual({ ok: false, errors: expected });
  }

  it("rejects an unregistered goal", () => {
    const goal = "connection.destroy";
    reject([], errors("unknown_goal", goal, GUIDE_GOAL_INDEX), goal);
  });

  it("rejects an unregistered target, in a popover and in a wait", () => {
    const target = "nav.secrets";
    reject(
      [
        { kind: "hint", target, message: "x", side: null },
        {
          kind: "wait",
          subject: "target",
          target,
          event: "activate",
          timeoutMs: 1000,
        },
      ],
      errors("unknown_target", target, 0, 1),
    );
  });

  it("rejects an unregistered route", () => {
    reject(routeSteps("/admin"), errors("unknown_route", "/admin", 0, 1));
  });

  it("rejects an unregistered predicate", () => {
    const predicate = "vault.locked";
    reject(
      [
        {
          kind: "wait",
          subject: "state",
          predicate,
          expected: false,
          timeoutMs: 1000,
        },
      ],
      errors("unknown_predicate", predicate, 0),
    );
  });
});

function expectFailure(
  source: string,
  stage: "parse" | "validate",
  vocab = vocabulary,
) {
  const result = compileGuide(source, vocab);
  expect(result).toMatchObject({ ok: false, stage });
  expect(Object.hasOwn(result, "program")).toBe(false);
  return result;
}

describe("compileGuide", () => {
  it("returns the program when the source parses and every identifier is known", () => {
    const result = compileGuide(
      programOf(
        'navigate "/connections"',
        'focus "connection.add" "Add a connection here." side=right',
        'wait target "connection.add" event=activate timeout=30000',
      ),
      vocabulary,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.program.instructions.length).toBe(3);
  });

  it("stops at the parse stage and yields no program", () => {
    expectFailure(programOf('click "#x"'), "parse");
  });

  it("stops at the validate stage and yields no program", () => {
    const result = expectFailure(
      programOf('focus "nav.secrets" "Here." side=top'),
      "validate",
    );
    if (!result.ok)
      expect(result.errors).toEqual(errors("unknown_target", "nav.secrets", 0));
  });

  it("reports a syntactically valid but unregistered route as a validation failure", () => {
    expectFailure(programOf('navigate "/admin/secrets"'), "validate");
  });

  it("reports an unusable route as a parse failure, before the vocabulary is consulted", () => {
    expectFailure(programOf('navigate "https://evil.example"'), "parse");
  });
});
