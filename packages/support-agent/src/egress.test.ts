import {
  type BoundaryValue,
  type MutableBoundaryObject,
  overlapCast,
} from "@opensesame/os-domain";
import { describe, expect, it } from "vitest";
import {
  SUPPORT_LIMITS,
  type SupportMessage,
  type SupportPageContext,
  type SupportRequest,
} from "./contract.js";
import {
  SupportEgressRefused,
  assertNoStructuralLeak,
  redactionWarning,
  sanitizeSupportRequest,
} from "./egress.js";
import { fakeSupportPageContext } from "./fake.js";

/**
 * The point of the boundary is that a declared type is not evidence, so the
 * fixtures below deliberately disagree with `SupportRequest`. That is exactly
 * the input the boundary exists to refuse.
 */
function asRequest(value: BoundaryValue): SupportRequest {
  // SAFETY: this fixture supplies runtime data whose declared type is a lie,
  // which is the boundary contract under test; nothing downstream trusts it.
  return overlapCast(value);
}

/** The same context, typed loosely so it can sit inside a hostile fixture. */
function contextValue(): BoundaryValue {
  // SAFETY: fakeSupportPageContext already builds a plain data tree; the cast
  // only widens its readonly arrays so the fixture can nest it.
  return overlapCast(fakeSupportPageContext());
}

function legitimateRequest(
  question = "How do I add a connection?",
  history: SupportMessage[] = [],
): SupportRequest {
  return { question, history, context: fakeSupportPageContext() };
}

function page(overrides: MutableBoundaryObject) {
  return {
    version: 1,
    pageId: "connections",
    route: "/connections",
    targets: [],
    routes: [],
    state: [],
    capabilities: [],
    goals: [],
    ...overrides,
  };
}

function target(overrides: MutableBoundaryObject) {
  return {
    id: "nav.connections",
    description: "nav",
    role: "navigation",
    mounted: true,
    ...overrides,
  };
}

describe("sanitizeSupportRequest", () => {
  it("passes a legitimate request through", () => {
    const sanitized = sanitizeSupportRequest(legitimateRequest());
    expect(sanitized.question).toBe("How do I add a connection?");
    expect(sanitized.context.targets).toHaveLength(3);
    expect(sanitized.context.targets[0]?.id).toBe("nav.connections");
    expect(sanitized.context.state[0]).toEqual({
      id: "vault.unlocked",
      value: true,
    });
  });

  it("rebuilds rather than copies, so later mutation of the input is invisible", () => {
    const history: SupportMessage[] = [{ role: "user", text: "earlier" }];
    const context = fakeSupportPageContext();
    const request: SupportRequest = {
      question: "How do I add a connection?",
      history,
      context,
    };
    const sanitized = sanitizeSupportRequest(request);

    expect(sanitized).not.toBe(request);
    expect(sanitized.history).not.toBe(history);
    expect(sanitized.context).not.toBe(context);
    expect(sanitized.context.targets).not.toBe(context.targets);
    expect(sanitized.context.targets[0]).not.toBe(context.targets[0]);

    history.push({ role: "assistant", text: "added later" });
    expect(sanitized.history).toHaveLength(1);
    expect(sanitized.history[0]?.text).toBe("earlier");
  });

  it.each([
    [
      "an element-like object anywhere in the payload",
      "what is this",
      () => ({
        context: page({
          targets: [target({ element: { nodeType: 1, tagName: "BUTTON" } })],
          routes: [...fakeSupportPageContext().routes],
        }),
      }),
    ],
    [
      "a function reaching the boundary",
      "what is this",
      () => ({ context: page({ onSelect: () => undefined }) }),
    ],
    [
      "a payload carrying a password",
      "why does this not work",
      () => ({
        context: contextValue(),
        password: "correct horse battery staple",
      }),
    ],
    [
      "a vault-record-like payload",
      "which account is this",
      () => ({ context: contextValue(), items: [{ id: "1", title: "Bank" }] }),
    ],
    [
      "an unexpected key even when it looks harmless",
      "hello",
      () => ({ context: contextValue(), sessionId: "s-1" }),
    ],
    [
      "a missing key rather than sending a partial context",
      "hello",
      () => ({}),
    ],
    [
      "an undeclared target role",
      "hello",
      () => ({ context: page({ targets: [target({ role: "wildcard" })] }) }),
    ],
    [
      "an over-long identifier rather than truncating it into another one",
      "hello",
      () => ({
        context: page({
          state: [{ id: `vault.${"x".repeat(80)}`, value: true }],
        }),
      }),
    ],
  ] as const)("refuses %s", (_reason, question, fields) => {
    const request = asRequest({ question, history: [], ...fields() });
    expect(() => sanitizeSupportRequest(request)).toThrow(SupportEgressRefused);
  });
});

describe("sanitizeSupportRequest limits", () => {
  it("clamps the question to maxQuestionChars", () => {
    const question = "q".repeat(SUPPORT_LIMITS.maxQuestionChars + 500);
    const sanitized = sanitizeSupportRequest(legitimateRequest(question));
    expect(sanitized.question).toHaveLength(SUPPORT_LIMITS.maxQuestionChars);
  });

  it("keeps only the most recent maxHistoryTurns", () => {
    const history = Array.from(
      { length: SUPPORT_LIMITS.maxHistoryTurns + 6 },
      (_, i): SupportMessage => ({ role: "user", text: `turn-${i}` }),
    );
    const sanitized = sanitizeSupportRequest(
      legitimateRequest("hello", history),
    );
    expect(sanitized.history).toHaveLength(SUPPORT_LIMITS.maxHistoryTurns);
    expect(sanitized.history[0]?.text).toBe("turn-6");
    expect(sanitized.history.at(-1)?.text).toBe(
      `turn-${SUPPORT_LIMITS.maxHistoryTurns + 5}`,
    );
  });

  it("clamps each history message to maxHistoryMessageChars", () => {
    const sanitized = sanitizeSupportRequest({
      question: "hello",
      history: [
        {
          role: "assistant",
          text: "m".repeat(SUPPORT_LIMITS.maxHistoryMessageChars + 100),
        },
      ],
      context: fakeSupportPageContext(),
    });
    expect(sanitized.history[0]?.text).toHaveLength(
      SUPPORT_LIMITS.maxHistoryMessageChars,
    );
  });

  it("clamps an over-long description instead of refusing it", () => {
    const request = asRequest({
      question: "hello",
      history: [],
      context: page({
        targets: [target({ description: "d".repeat(4000) })],
        help: [],
        tools: [],
      }),
    });
    const sanitized = sanitizeSupportRequest(request);
    expect(sanitized.context.targets[0]?.description).toHaveLength(240);
  });
});

describe("sanitizeSupportRequest written help and tools", () => {
  it("rebuilds help entries and tool descriptions field by field", () => {
    const request = legitimateRequest();
    const { help, tools } = sanitizeSupportRequest(request).context;
    expect(help).toEqual(fakeSupportPageContext().help);
    expect(tools).toEqual(fakeSupportPageContext().tools);
    expect(help[0]).not.toBe(request.context.help[0]);
    expect(tools[0]).not.toBe(request.context.tools[0]);
  });

  it("refuses a help entry or tool that carries an undeclared key", () => {
    const base = fakeSupportPageContext();
    for (const extra of [
      { help: [{ ...base.help[0], element: {} }] },
      { tools: [{ ...base.tools[0], execute: () => null }] },
    ]) {
      const context: MutableBoundaryObject = overlapCast({ ...base, ...extra });
      const request = asRequest({ question: "hello", history: [], context });
      expect(() => sanitizeSupportRequest(request)).toThrow(
        SupportEgressRefused,
      );
    }
  });

  it("caps help entries and tools at their budgets and clamps an answer", () => {
    const base = fakeSupportPageContext();
    const help: BoundaryValue[] = [];
    for (let index = 0; index < SUPPORT_LIMITS.maxHelpEntries + 3; index += 1) {
      help.push({
        id: `help.n${index}`,
        title: "a topic",
        answer: "a".repeat(SUPPORT_LIMITS.maxHelpAnswerChars + 50),
        goal: null,
      });
    }
    const tools: BoundaryValue[] = [];
    for (let index = 0; index < SUPPORT_LIMITS.maxTools + 3; index += 1) {
      tools.push({
        name: `opensesame_n${index}`,
        description: "a tool",
        exposed: false,
      });
    }
    const oversized: MutableBoundaryObject = overlapCast({ ...base });
    oversized.help = help;
    oversized.tools = tools;
    const sanitized = sanitizeSupportRequest(
      asRequest({ question: "hello", history: [], context: oversized }),
    );
    expect(sanitized.context.help).toHaveLength(SUPPORT_LIMITS.maxHelpEntries);
    expect(sanitized.context.help[0]?.answer).toHaveLength(
      SUPPORT_LIMITS.maxHelpAnswerChars,
    );
    expect(sanitized.context.tools).toHaveLength(SUPPORT_LIMITS.maxTools);
  });
});

describe("assertNoStructuralLeak", () => {
  const context: SupportPageContext = fakeSupportPageContext();

  it("accepts a plain data tree", () => {
    expect(() =>
      assertNoStructuralLeak({
        question: "hello",
        history: [{ role: "user", text: "hi" }],
        depth: { deeper: [1, true, null, "text"] },
      }),
    ).not.toThrow();
    expect(() => assertNoStructuralLeak(context.route)).not.toThrow();
  });

  it.each([
    ["a function", { callback: () => undefined }],
    [
      "an object carrying nodeType",
      { nested: { nodeType: 1, textContent: "x" } },
    ],
    [
      "a document-like or window-like object",
      { view: { document: {}, location: {} } },
    ],
  ] as const)("refuses %s", (_kind, value) => {
    expect(() => assertNoStructuralLeak(value)).toThrow(SupportEgressRefused);
  });

  it("refuses every denylisted key, however it is spelled", () => {
    const denied = [
      "password",
      "secret",
      "token",
      "totp",
      "privateKey",
      "private_key",
      "recoveryCode",
      "cardNumber",
      "note",
      "items",
      "folders",
      "vault",
      "cookie",
      "authorization",
      "Authorization",
      "userToken",
    ];
    for (const key of denied) {
      expect(() => assertNoStructuralLeak({ [key]: "x" })).toThrow(
        SupportEgressRefused,
      );
    }
  });

  it("refuses an accessor rather than invoking it", () => {
    let read = 0;
    const trap = Object.defineProperty({}, "answer", {
      enumerable: true,
      configurable: true,
      get(): string {
        read += 1;
        return "leaked";
      },
    });
    expect(() => assertNoStructuralLeak({ trap })).toThrow(
      SupportEgressRefused,
    );
    expect(read).toBe(0);
  });

  it("refuses a reference cycle", () => {
    const cycle: MutableBoundaryObject = {};
    cycle.child = cycle;
    expect(() => assertNoStructuralLeak(cycle)).toThrow(SupportEgressRefused);
  });

  it("refuses a host type masquerading as data", () => {
    expect(() => assertNoStructuralLeak({ at: new Date() })).toThrow(
      SupportEgressRefused,
    );
    expect(() => assertNoStructuralLeak({ index: new Map() })).toThrow(
      SupportEgressRefused,
    );
  });

  it("names the field but never the value it refused", () => {
    let refusal: SupportEgressRefused | null = null;
    try {
      assertNoStructuralLeak({ profile: { password: "hunter2" } });
    } catch (cause) {
      refusal = cause instanceof SupportEgressRefused ? cause : null;
    }
    expect(refusal).not.toBeNull();
    expect(refusal?.code).toBe("EGRESS_REFUSED");
    expect(refusal?.field).toBe("value.profile.password");
    expect(refusal?.message).not.toContain("hunter2");
  });
});

describe("redactionWarning", () => {
  it("is fixed and honest about what it cannot do", () => {
    const warning = redactionWarning();
    expect(warning).toBe(redactionWarning());
    expect(warning).toContain("leave your device");
    expect(warning).toContain("Do not paste a password");
    expect(warning).toContain("nothing here can tell that a secret is hidden");
    expect(warning.toLowerCase()).not.toContain("redact");
    expect(warning.toLowerCase()).not.toContain("we remove");
  });
});

describe("an account's login-method secrets (ADR 0172, 0173)", () => {
  it("refuses every key a method keeps a secret under", () => {
    for (const key of [
      "pepper",
      "sealed",
      "oprfKeyB64",
      "serverSetup",
      "registrationRecord",
      "apiKey",
      "clientSecret",
      "refreshToken",
    ]) {
      expect(() => assertNoStructuralLeak({ [key]: "x" })).toThrow(/refused/);
    }
  });
});
