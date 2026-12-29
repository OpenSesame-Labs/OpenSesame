import { describe, expect, it } from "vitest";

import {
  GUIDE_LANG_HEADER,
  type GuideProgram,
  AUTHORED_GUIDE_LIMITS as authored,
  GUIDE_LIMITS as model,
} from "./ast.js";
import { MAX_ROUTE_ID_CHARS, isGuideRouteId } from "./ids.js";
import { parseGuide } from "./parse.js";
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

function sourceFor(goal: string, ...lines: string[]) {
  return [GUIDE_LANG_HEADER, `goal "${goal}"`, ...lines].join("\n");
}
const programOf = (...lines: string[]) =>
  sourceFor("connection.create", ...lines);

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

const wait = { kind: "wait", timeoutMs: 1000 } as const;

function routeSteps(route: string): GuideProgram["instructions"] {
  return [
    { kind: "navigate", route },
    { ...wait, subject: "route", route },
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
    const result = validateGuide({ ...known, goal, instructions }, vocabulary);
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
        { ...wait, subject: "target", target, event: "activate" },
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
      [{ ...wait, subject: "state", predicate, expected: false }],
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

describe("the budget a program is read under", () => {
  const goal = "vault.item.create";
  function tutorial(count: number) {
    const steps = Array.from(
      { length: count },
      (_, i) => `say "Step ${i + 1}."`,
    );
    return sourceFor(goal, ...steps, "end");
  }
  const long = tutorial(12);
  const accepts = (text: string) => parseGuide(text, authored).ok;

  it("holds a model's trajectory to eight instructions", () => {
    expect(parseGuide(tutorial(7)).ok).toBe(true);
    expect(parseGuide(long)).toMatchObject({
      ok: false,
      errors: [{ code: "too_many_instructions" }],
    });
  });

  it("lets a checked-in tutorial run longer, and no further than its own budget", () => {
    // The final end instruction also counts.
    const max = authored.maxInstructions;
    expect(accepts(long)).toBe(true);
    expect(accepts(tutorial(39))).toBe(true);
    expect(accepts(tutorial(max))).toBe(false);
    expect(accepts(tutorial(max + 1))).toBe(false);
  });

  it("widens only the size: the text budget and the timeout range are the same", () => {
    expect(authored).toEqual({
      ...model,
      maxInstructions: 40,
      maxProgramBytes: 16_384,
      maxLines: 96,
    });
    const wordy = "x".repeat(model.maxMessageChars + 1);
    expect(accepts(sourceFor(goal, `say "${wordy}"`))).toBe(false);
  });

  it("is chosen by the caller of the compiler, never by the program", () => {
    const vocab = { goals: [goal], targets: [], routes: [], predicates: [] };
    expectFailure(long, "parse", vocab);
    expect(compileGuide(long, vocab, authored).ok).toBe(true);
  });

  it("refuses a program that is too many bytes or lines for its budget", () => {
    const text = tutorial(5);
    expect(accepts(text + "\n".repeat(120))).toBe(false);
    expect(accepts(text + " ".repeat(authored.maxProgramBytes))).toBe(false);
  });
});

const AI_ROUTE = "/settings/features/ai/support.local-ai";
const aiVocabulary = {
  goals: ["settings.ai"],
  targets: [],
  routes: [AI_ROUTE],
  predicates: [],
};

function routeLines(route: string) {
  const id = JSON.stringify(route);
  return [`navigate ${id}`, `wait route ${id} timeout=1000`];
}
function compileRoute(route: string) {
  return compileGuide(
    sourceFor("settings.ai", ...routeLines(route)),
    aiVocabulary,
  );
}

describe("dotted guide route namespaces", () => {
  it("compiles navigation and a wait for the registered local AI settings page", () => {
    expect(compileRoute(AI_ROUTE)).toEqual({
      ok: true,
      program: {
        version: 1,
        goal: "settings.ai",
        instructions: routeSteps(AI_ROUTE),
      },
    });
  });

  it("preserves root, nested and hyphenated paths alongside dotted segments", () => {
    for (const route of [
      "/",
      "/connections",
      "/settings/item-types",
      AI_ROUTE,
      "/settings/model-family.v2/local-ai.provider-1",
    ]) {
      expect(isGuideRouteId(route), route).toBe(true);
    }
  });

  it("keeps the 64-character limit for dotted paths", () => {
    expect(MAX_ROUTE_ID_CHARS).toBe(64);
    const route = `/${"a".repeat(MAX_ROUTE_ID_CHARS - 3)}.a`;
    expect(route.length).toBe(MAX_ROUTE_ID_CHARS);
    expect(isGuideRouteId(route)).toBe(true);
    expect(isGuideRouteId(`${route}a`)).toBe(false);
  });

  it.each([
    "/settings/features/ai/support.remote-ai",
    `${AI_ROUTE}/details`,
    `${AI_ROUTE}-other`,
    "/settings/features/ai",
  ])(
    "requires exact live membership for %s in navigation and waits",
    (route) => {
      expect(isGuideRouteId(route)).toBe(true);
      expect(compileRoute(route)).toEqual({
        ok: false,
        stage: "validate",
        errors: errors("unknown_route", route, 0, 1),
      });
    },
  );
});

const malformedRoutes = [
  "",
  "settings/features/ai/support.local-ai",
  "javascript:alert(1)",
  "data:text/html,<script>alert(1)</script>",
  "https://evil.example/settings",
  "http://evil.example",
  "//evil.example",
  "///settings",
  "/settings//ai",
  "/settings/",
  ".",
  "..",
  "../../etc",
  "/./settings",
  "/settings/../vault",
  "/settings/support..local-ai",
  "/settings/.support",
  "/settings/support.",
  "/settings/-support",
  "/settings/support-",
  "/settings/support.-local-ai",
  "/settings/support-.local-ai",
  "/settings/support--local-ai",
  "/settings/Support.local-ai",
  "/settings/support_local-ai",
  "/settings/support:local-ai",
  "/settings/support.local-ai?next=https://evil.example",
  "/settings/support.local-ai#control",
  "/settings/support.local-ai;next=vault",
  "/settings/support%2flocal-ai",
  "/settings/support%2Flocal-ai",
  "/settings/support%5clocal-ai",
  "/settings/%2e%2e/vault",
  "/settings/support%252flocal-ai",
  "/settings/support%2elocal-ai",
  "/settings/support\\local-ai",
  "/settings/support local-ai",
  "/settings/支持.local-ai",
  '/settings/[data-secret="x"]',
  "/settings/*",
  "/settings/support.local-ai>vault",
  "/settings/support\nlocal-ai",
  "/settings/support\u0000local-ai",
  `/${"a".repeat(MAX_ROUTE_ID_CHARS)}`,
];

describe("guide route refusals", () => {
  it.each(malformedRoutes)(
    "refuses %j before consulting even a matching vocabulary",
    (route) => {
      expect(isGuideRouteId(route)).toBe(false);
      for (const line of routeLines(route)) {
        expectFailure(sourceFor("settings.ai", line), "parse", {
          ...aiVocabulary,
          routes: [route],
        });
      }
    },
  );
});
