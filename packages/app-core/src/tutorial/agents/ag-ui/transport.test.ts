/** @vitest-environment jsdom */
/** @vitest-environment-options { "url": "https://support.example.com/app/" } */
/** Stub the client for protocol tests and use the real SSE reader for cancellation. */
import type { JsonValue } from "@opensesame/os-domain";
import { SupportError } from "@opensesame/support-agent";
import { describe, expect, it } from "vitest";
import { type AgUiEndpoint, readAgUiEndpointUrl } from "./endpoint.js";
import type { AgUiOutboundBody } from "./outbound.js";
import {
  type AgUiClientLoader,
  type AgUiFetch,
  type AgUiHttpOpen,
  createAgUiTransport,
} from "./transport.js";

function endpoint(): AgUiEndpoint {
  const parsed = readAgUiEndpointUrl("https://support.example.com/agui");
  if (parsed === null) throw new Error("fixture endpoint must be accepted");
  return parsed;
}

const BODY: AgUiOutboundBody = {
  version: 2,
  pageId: "pages",
  route: "connections",
  featureIds: [],
  question: "How do I add a connection?",
};

function fakeResponse(status: number): Response {
  return new Response(null, {
    status,
    headers: { "X-OpenSesame-Support-Session": "active" },
  });
}

type Attempt = { readonly input: string; readonly init: RequestInit };

/**
 * A client that behaves the way `@ag-ui/client` does: it defers the request
 * until subscription, then turns it into events or an error.
 */
function fakeLoader(
  events: readonly JsonValue[],
  closed: string[],
): AgUiClientLoader {
  return async () => ({
    open: (request: AgUiHttpOpen) => ({
      subscribe: (observer) => {
        void request().then(
          () => {
            for (const event of events) observer.next(event);
            observer.complete();
          },
          (cause: Error) => observer.error(cause),
        );
        return {
          unsubscribe: () => {
            closed.push("unsubscribed");
          },
        };
      },
    }),
  });
}

async function drain(stream: AsyncIterable<JsonValue>): Promise<JsonValue[]> {
  const seen: JsonValue[] = [];
  for await (const event of stream) seen.push(event);
  return seen;
}

function fakeRun({
  events = [],
  reply = async () => fakeResponse(200),
  signal = new AbortController().signal,
}: {
  events?: readonly JsonValue[];
  reply?: AgUiFetch;
  signal?: AbortSignal;
}) {
  const attempts: Attempt[] = [];
  const closed: string[] = [];
  const transport = createAgUiTransport({
    loadClient: fakeLoader(events, closed),
    fetchImpl: (input, init) => {
      attempts.push({ input, init });
      return reply(input, init);
    },
  });
  const result = drain(transport({ endpoint: endpoint(), body: BODY, signal }));
  return { attempts, closed, result };
}

describe("createAgUiTransport", () => {
  it.each([401, 204])(
    "does not POST without an authenticated marker (%s)",
    async (status) => {
      const { attempts, result } = fakeRun({
        reply: async () => new Response(null, { status }),
      });
      await expect(result).rejects.toThrow();
      expect(attempts.map((attempt) => attempt.init.method)).toEqual(["HEAD"]);
      expect(attempts[0]?.init.body).toBeUndefined();
    },
  );
  it("checks a same-origin session before posting without redirects", async () => {
    const { attempts, result } = fakeRun({
      events: [{ type: "RUN_FINISHED" }],
    });
    await result;

    expect(attempts).toHaveLength(2);
    expect(attempts[0]?.init.method).toBe("HEAD");
    expect(attempts[0]?.init.body).toBeUndefined();
    const attempt = attempts[1];
    expect(attempt?.input).toBe("https://support.example.com/agui");
    expect(attempt?.init.method).toBe("POST");
    expect(attempt?.init.credentials).toBe("same-origin");
    expect(attempt?.init.redirect).toBe("error");
    expect(attempt?.init.referrerPolicy).toBe("no-referrer");
    expect(attempt?.init.cache).toBe("no-store");
    expect(attempt?.init.headers).toStrictEqual({
      "content-type": "application/json",
      accept: "text/event-stream",
    });
    expect(attempt?.init.body).toBe(JSON.stringify(BODY));
  });

  it("yields the events the client decodes, then releases the subscription", async () => {
    const events: JsonValue[] = [
      { type: "TEXT_MESSAGE_START", messageId: "m1" },
      { type: "TEXT_MESSAGE_CONTENT", messageId: "m1", delta: "hi" },
    ];
    const { result, closed } = fakeRun({ events: structuredClone(events) });
    expect(await result).toStrictEqual(events);
    expect(closed).toEqual(["unsubscribed"]);
  });

  it("refuses a non-200 answer before any event is decoded", async () => {
    const { result } = fakeRun({
      events: [{ type: "TEXT_MESSAGE_CHUNK", delta: "x" }],
      reply: async (_input, init) =>
        fakeResponse(init.method === "HEAD" ? 200 : 502),
    });
    await expect(result).rejects.toBeInstanceOf(SupportError);
    await expect(result).rejects.toMatchObject({
      code: "AGENT_PROTOCOL_ERROR",
    });
    await expect(result).rejects.toThrow("502");
  });

  it("surfaces a connection failure as a stream error", async () => {
    const { result } = fakeRun({
      reply: async () => {
        throw new Error("network unreachable");
      },
    });
    await expect(result).rejects.toBeInstanceOf(Error);
  });

  it("makes no request at all when the run is already cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    const { result, attempts } = fakeRun({
      events: [{ type: "RUN_FINISHED" }],
      signal: controller.signal,
    });
    expect(await result).toEqual([]);
    expect(attempts).toHaveLength(0);
  });
});

type PostObservation = { signal?: AbortSignal | null; sawAbort: boolean };

function liveStream() {
  const caller = new AbortController();
  const post: PostObservation = {
    sawAbort: false,
  };
  const transport = createAgUiTransport({
    fetchImpl: async (_input, init) => {
      if (init.method === "HEAD") return fakeResponse(200);
      post.signal = init.signal;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            new TextEncoder().encode(
              'data: {"type":"TEXT_MESSAGE_START","messageId":"m"}\n\n',
            ),
          );
          init.signal?.addEventListener(
            "abort",
            () => {
              post.sawAbort = true;
              controller.error(new DOMException("Aborted", "AbortError"));
            },
            { once: true },
          );
        },
      });
      return new Response(body, {
        headers: { "content-type": "text/event-stream" },
      });
    },
  });
  const stream = transport({
    endpoint: endpoint(),
    body: { ...BODY, question: "help" },
    signal: caller.signal,
  });
  return { stream, caller, post };
}

it("aborts a live response when the consumer stops, without aborting its caller", async () => {
  const { stream, caller, post } = liveStream();
  for await (const _event of stream) break;
  expect(post.signal?.aborted).toBe(true);
  expect(post.sawAbort).toBe(true);
  expect(caller.signal.aborted).toBe(false);
});

it("forwards a caller abort while an actual client reader is open", async () => {
  const { stream, caller, post } = liveStream();
  const iterator = stream[Symbol.asyncIterator]();
  expect((await iterator.next()).done).toBe(false);
  caller.abort("caller stopped");
  expect((await iterator.next()).done).toBe(true);
  expect(post.signal?.aborted).toBe(true);
  expect(post.signal?.reason).toBe("caller stopped");
  expect(post.sawAbort).toBe(true);
});
