import { describe, expect, it } from "vitest";
import {
  type SupportAgentPort,
  SupportError,
  type SupportRequest,
  type SupportRunOptions,
} from "./contract.js";
import {
  createFakeSupportAgent,
  fakeAgentAlwaysUnavailable,
  fakeAgentAnswering,
  fakeAgentDownloadable,
  fakeAgentDownloading,
  fakeAgentFailing,
  fakeAgentHanging,
  fakeAgentReplanning,
  fakeSupportPageContext,
} from "./fake.js";
import { createSupportSession } from "./session.js";
import { supportVocabulary } from "./turn.js";

function ask(question: string): SupportRequest {
  return { question, history: [], context: fakeSupportPageContext() };
}

const OPEN: SupportRunOptions = { signal: new AbortController().signal };

describe("createFakeSupportAgent", () => {
  it("matches a rule by substring, case-insensitively", async () => {
    const agent = createFakeSupportAgent({
      rules: [{ match: "connection", answer: "Open Connections." }],
      fallback: { match: /.*/, answer: "I do not know." },
    });
    expect((await agent.run(ask("Add a CONNECTION?"), OPEN)).answer).toBe(
      "Open Connections.",
    );
  });

  it("matches a rule by pattern", async () => {
    const agent = createFakeSupportAgent({
      rules: [{ match: /^unlock/i, answer: "Use the vault key." }],
      fallback: { match: /.*/, answer: "I do not know." },
    });
    expect((await agent.run(ask("Unlock this"), OPEN)).answer).toBe(
      "Use the vault key.",
    );
    expect((await agent.run(ask("Something else"), OPEN)).answer).toBe(
      "I do not know.",
    );
  });

  it("falls back to a built-in refusal when the script has no default", async () => {
    const agent = createFakeSupportAgent({});
    expect((await agent.run(ask("anything"), OPEN)).answer).toContain(
      "not have enough of this page's context",
    );
  });

  it("records every request it was handed", async () => {
    const agent = createFakeSupportAgent({});
    await agent.run(ask("first"), OPEN);
    await agent.run(ask("second"), OPEN);
    expect(agent.calls().map((call) => call.question)).toEqual([
      "first",
      "second",
    ]);
  });

  it("returns the guide the script attached, valid or not", async () => {
    const agent = fakeAgentAnswering("Answer.", 'click "#x"');
    const turn = await agent.run(ask("anything"), OPEN);
    expect(turn.guide).toBe('click "#x"');
    expect(turn.answer).toBe("Answer.");
  });

  it("reports an unavailable model", async () => {
    const agent = fakeAgentAlwaysUnavailable("model_not_downloaded");
    expect(await agent.availability()).toEqual({
      kind: "unavailable",
      reason: "model_not_downloaded",
    });
  });

  it("reports downloadable and downloading", async () => {
    expect(await fakeAgentDownloadable().availability()).toEqual({
      kind: "downloadable",
    });
    expect(await fakeAgentDownloading(0.4).availability()).toEqual({
      kind: "downloading",
      progress: 0.4,
    });
  });

  it("lets a rule change availability as a side effect of a run", async () => {
    const agent = createFakeSupportAgent({
      rules: [
        {
          match: "download",
          answer: "Starting.",
          availability: { kind: "downloading", progress: 0.1 },
        },
      ],
    });
    expect(await agent.availability()).toEqual({ kind: "ready" });
    await agent.run(ask("download the model"), OPEN);
    expect(await agent.availability()).toEqual({
      kind: "downloading",
      progress: 0.1,
    });
  });

  it("rejects with a scripted protocol error", async () => {
    const agent = fakeAgentFailing("AGENT_PROTOCOL_ERROR");
    await expect(agent.run(ask("anything"), OPEN)).rejects.toBeInstanceOf(
      SupportError,
    );
  });

  it("hangs until the caller aborts, then rejects as aborted", async () => {
    const agent = fakeAgentHanging();
    const controller = new AbortController();
    const pending = agent.run(ask("anything"), { signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: "AGENT_ABORTED" });
  });

  it("rejects immediately when handed an already-aborted signal", async () => {
    const controller = new AbortController();
    controller.abort();
    const agent = createFakeSupportAgent({});
    await expect(
      agent.run(ask("anything"), { signal: controller.signal }),
    ).rejects.toMatchObject({ code: "AGENT_ABORTED" });
  });

  it("walks a replan sequence and repeats its last step", async () => {
    const agent = fakeAgentReplanning([
      { answer: "Step one.", guide: "guide/1" },
      { answer: "Step two." },
    ]);
    expect((await agent.run(ask("go"), OPEN)).answer).toBe("Step one.");
    expect((await agent.run(ask("go"), OPEN)).answer).toBe("Step two.");
    expect((await agent.run(ask("go"), OPEN)).answer).toBe("Step two.");
  });

  it("stops answering once destroyed", async () => {
    const agent = createFakeSupportAgent({});
    expect(agent.destroyed()).toBe(false);
    agent.destroy();
    expect(agent.destroyed()).toBe(true);
    expect(await agent.availability()).toEqual({
      kind: "unavailable",
      reason: "no_local_model",
    });
    await expect(agent.run(ask("anything"), OPEN)).rejects.toMatchObject({
      code: "AGENT_UNAVAILABLE",
    });
  });

  it("takes an availability override after construction", async () => {
    const agent = createFakeSupportAgent({});
    agent.setAvailability({ kind: "unavailable", reason: "vault_locked" });
    expect(await agent.availability()).toEqual({
      kind: "unavailable",
      reason: "vault_locked",
    });
  });
});

describe("fakeSupportPageContext", () => {
  it("is a fresh, registry-flavoured context every time", () => {
    const first = fakeSupportPageContext();
    const second = fakeSupportPageContext();
    expect(first).not.toBe(second);
    expect(first).toEqual(second);
    expect(first.targets.map((target) => target.id)).toContain(
      "nav.connections",
    );
    expect(first.state.map((fact) => fact.id)).toContain("vault.unlocked");
  });
});

const QUESTION = "How do I add a connection?";

function sessionFor(port: SupportAgentPort) {
  const context = fakeSupportPageContext();
  const vocabulary = supportVocabulary(context);
  return createSupportSession({ port, vocabulary, readContext: () => context });
}

const answering = (answer = "Open Connections.") =>
  createFakeSupportAgent({ fallback: { match: /.*/, answer } });

async function asked(port: SupportAgentPort, question = QUESTION) {
  const session = sessionFor(port);
  await session.ask(question);
  return session;
}

// Wait for the port to receive each question before cancelling or replying.
function gatedSession() {
  const replies: ((answer: string) => void)[] = [];
  let started: () => void;
  const session = sessionFor({
    availability: async () => ({ kind: "ready" }),
    destroy() {},
    run: () =>
      new Promise((resolve) => {
        const empty = { guide: null, suggestedQuestions: [] };
        replies.push((answer) => resolve({ ...empty, answer }));
        started();
      }),
  });
  async function begin(question: string) {
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const done = session.ask(question);
    await ready;
    return { done };
  }
  const texts = () => session.messages().map((m) => m.text);
  return { session, begin, replies, texts };
}

async function failure(port: SupportAgentPort, error: string) {
  const session = await asked(port);
  expect(session.snapshot()).toMatchObject({ status: "error", error });
  expect(session.messages()).toHaveLength(1);
}

function guided(instruction: string) {
  const guide = `guide/1\ngoal "connection.create"\n${instruction}`;
  return asked(fakeAgentAnswering("Open Connections.", guide));
}

describe("createSupportSession", () => {
  it("records the question and the answer in order", async () => {
    const answer = "Open Connections from the sidebar.";
    const session = await asked(answering(answer));
    expect(session.messages()).toEqual([
      { role: "user", text: QUESTION },
      { role: "assistant", text: answer },
    ]);
    expect(session.snapshot()).toMatchObject({ status: "idle", error: null });
  });
  it("ignores an empty question", async () => {
    const agent = createFakeSupportAgent({});
    const session = await asked(agent, "   ");
    expect(session.messages()).toEqual([]);
    expect(agent.calls()).toHaveLength(0);
  });
  it("discards a superseded answer that arrives late", async () => {
    const { session, begin, replies, texts } = gatedSession();
    const first = await begin("one");
    expect(replies).toHaveLength(1);
    const second = await begin("two");
    expect(replies).toHaveLength(2);
    replies[1]?.("second answer");
    await second.done;
    replies[0]?.("first answer");
    await first.done;
    expect(texts()).toEqual(["one", "two", "second answer"]);
    expect(session.snapshot().status).toBe("idle");
  });
  it("drops the answer to a cancelled ask", async () => {
    const { session, begin, replies, texts } = gatedSession();
    const pending = await begin("one");
    session.cancel();
    replies[0]?.("too late");
    await pending.done;
    expect(texts()).toEqual(["one"]);
    expect(session.snapshot().status).toBe("idle");
  });

  it("reports an unavailable agent without inventing an answer", async () => {
    const agent = fakeAgentAlwaysUnavailable("model_not_downloaded");
    await failure(agent, "AGENT_UNAVAILABLE");
  });
  it("surfaces a transport failure as a code, not as prose", async () => {
    const error = "AGENT_PROTOCOL_ERROR";
    await failure(fakeAgentFailing(error), error);
  });
  it("clears the transcript without dropping the provider session", async () => {
    const agent = answering();
    const session = await asked(agent);
    session.clear();
    expect(session.messages()).toEqual([]);
    expect(agent.destroyed()).toBe(false);
    expect(session.snapshot().status).toBe("idle");
  });
  it("empties the transcript and destroys the port on destroy", async () => {
    const agent = answering();
    const session = await asked(agent);
    expect(session.messages()).toHaveLength(2);
    session.destroy();
    expect(session.messages()).toEqual([]);
    expect(agent.destroyed()).toBe(true);
    expect(session.snapshot().status).toBe("destroyed");
    await session.ask("still there?");
    expect(session.messages()).toEqual([]);
    expect(session.snapshot().error).toBe("AGENT_UNAVAILABLE");
  });
  it("publishes snapshots until the subscriber unsubscribes", async () => {
    const seen: string[] = [];
    const session = sessionFor(answering());
    const unsubscribe = session.subscribe(({ status }) => seen.push(status));
    await session.ask(QUESTION);
    const afterFirst = seen.length;
    expect(afterFirst).toBeGreaterThan(0);
    expect(seen).toContain("asking");
    unsubscribe();
    await session.ask("And how do I remove one?");
    expect(seen).toHaveLength(afterFirst);
  });

  it("carries a compiled program through to the snapshot", async () => {
    const session = await guided(
      'focus "nav.connections" "Open Connections to begin." side=right',
    );
    expect(session.snapshot().program?.goal).toBe("connection.create");
    expect(session.snapshot().guideError).toBeNull();
  });
  it("keeps the answer when the guide fails to compile", async () => {
    const session = await guided('click "#x"');
    expect(session.messages().at(-1)?.text).toBe("Open Connections.");
    expect(session.snapshot().program).toBeNull();
    expect(session.snapshot().guideError?.codes).toContain(
      "unknown_instruction",
    );
  });
});
