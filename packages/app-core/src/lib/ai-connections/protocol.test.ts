import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { validateAiConnection } from "./configuration.js";
import { inferAiConnection } from "./inference.js";
import { aiConnectionDraft } from "./presets.js";
import { aiHttpFixture } from "./protocol.test-support.js";
import { readAiTextStream } from "./stream.js";

afterEach(() => vi.restoreAllMocks());

const input = {
  model: "test-model",
  maxOutputTokens: 32,
  messages: [
    { role: "system", content: "Be brief." },
    { role: "user", content: "Hello" },
  ] as const,
};
const contracts = [
  {
    family: "openai_responses",
    path: "/custom/v1/responses",
    frames: [
      '{"type":"response.output_text.delta","delta":"Hello "}',
      '{"type":"response.output_text.delta","delta":"world"}',
      '{"type":"response.completed","response":{"status":"completed"}}',
    ],
    reply: {
      status: "completed",
      output: [
        {
          type: "message",
          content: [{ type: "output_text", text: "Responses answer" }],
        },
      ],
    },
    answer: "Responses answer",
  },
  {
    family: "openai_chat",
    path: "/custom/v1/chat/completions",
    frames: [
      '{"choices":[{"delta":{"role":"assistant"}}]}',
      '{"choices":[{"delta":{"content":"Hello "}}]}',
      '{"choices":[{"delta":{"content":"world"}}]}',
      "[DONE]",
    ],
    reply: { choices: [{ message: { content: "Chat answer" } }] },
    answer: "Chat answer",
  },
  {
    family: "anthropic_messages",
    path: "/custom/v1/messages",
    frames: [
      '{"type":"content_block_start","content_block":{"type":"text","text":""}}',
      '{"type":"content_block_delta","delta":{"type":"text_delta","text":"Hello "}}',
      '{"type":"content_block_delta","delta":{"type":"text_delta","text":"world"}}',
      '{"type":"message_stop"}',
    ],
    reply: {
      type: "message",
      content: [{ type: "text", text: "Messages answer" }],
    },
    answer: "Messages answer",
  },
  {
    family: "gemini_generate_content",
    path: "/custom/v1/models/test-model:generateContent",
    streamPath: "/custom/v1/models/test-model:streamGenerateContent?alt=sse",
    frames: [
      '{"candidates":[{"content":{"parts":[{"text":"Hello "}]}}]}',
      '{"candidates":[{"content":{"parts":[{"text":"world"}]},"finishReason":"STOP"}]}',
    ],
    reply: {
      candidates: [{ content: { parts: [{ text: "Gemini answer" }] } }],
    },
    answer: "Gemini answer",
  },
] as const;

type Contract = (typeof contracts)[number];
async function exchange(contract: Contract, format: "json" | "sse") {
  const streaming = format === "sse";
  const apiKey = streaming ? "private-stream-key" : "private-api-key";
  const fixture = await aiHttpFixture((_request, response) => {
    if (!streaming) {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(contract.reply));
      return;
    }
    response.setHeader("content-type", "text/event-stream");
    for (const frame of contract.frames)
      response.write(`data: ${frame}\r\n\r\n`);
    response.end();
  });
  onTestFinished(fixture.close);
  const draft = validateAiConnection({
    ...aiConnectionDraft("byo-ai"),
    family: contract.family,
    baseUrl: fixture.baseUrl,
    model: "test-model",
    apiKey,
  });
  const chunks: string[] = [];
  const result = await inferAiConnection(
    draft,
    streaming
      ? { model: draft.model, messages: [{ role: "user", content: "Hello" }] }
      : { ...input, messages: [...input.messages] },
    fixture.transport,
    streaming ? vi.fn() : () => fixture.transport.assertCurrent(),
    streaming ? (text) => chunks.push(text) : undefined,
  );
  expect(fixture.requests).toHaveLength(1);
  const request = fixture.requests[0];
  if (!request)
    throw new Error("The independent HTTP fixture received no request.");
  const path =
    streaming && "streamPath" in contract ? contract.streamPath : contract.path;
  expect(request.path).toBe(path);
  expect(request.method).toBe("POST");
  expect(request.path).not.toContain(apiKey);
  return { request, result, chunks };
}

describe("actual AI HTTP families", () => {
  it.each(contracts)(
    "uses $family wire format at the saved custom base",
    async (contract) => {
      const { request, result } = await exchange(contract, "json");
      expect(result.answer).toBe(contract.answer);
      const body = JSON.parse(request.body);
      if (contract.family === "openai_responses") {
        expect(request.headers.authorization).toBe("Bearer private-api-key");
        expect(body).toMatchObject({
          model: "test-model",
          input: input.messages,
          max_output_tokens: 32,
          stream: false,
        });
        expect(body).not.toHaveProperty("messages");
      } else if (contract.family === "openai_chat") {
        expect(request.headers.authorization).toBe("Bearer private-api-key");
        expect(body).toMatchObject({
          model: "test-model",
          messages: input.messages,
          max_completion_tokens: 32,
          stream: false,
        });
      } else if (contract.family === "anthropic_messages") {
        expect(request.headers["x-api-key"]).toBe("private-api-key");
        expect(request.headers.authorization).toBeUndefined();
        expect(request.headers["anthropic-version"]).toBe("2023-06-01");
        expect(body).toMatchObject({
          model: "test-model",
          system: "Be brief.",
          messages: [{ role: "user", content: "Hello" }],
          max_tokens: 32,
        });
      } else {
        expect(request.headers["x-goog-api-key"]).toBe("private-api-key");
        expect(request.headers.authorization).toBeUndefined();
        expect(body).toMatchObject({
          contents: [{ role: "user", parts: [{ text: "Hello" }] }],
          systemInstruction: { parts: [{ text: "Be brief." }] },
          generationConfig: { maxOutputTokens: 32 },
        });
        expect(body).not.toHaveProperty("messages");
      }
    },
  );

  it("allows explicit no-auth local endpoints and refuses a different model before HTTP", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const lifetime = new AbortController();
    const draft = validateAiConnection({
      ...aiConnectionDraft("byo-ai"),
      baseUrl: "http://localhost:11434/v1",
      model: "test-model",
      authentication: "none",
      apiKey: "ignored-key",
    });
    expect(draft.apiKey).toBe("");
    await expect(
      inferAiConnection(
        draft,
        { ...input, model: "other", messages: [...input.messages] },
        { fetch: fetcher, signal: lifetime.signal, assertCurrent: vi.fn() },
        vi.fn(),
      ),
    ).rejects.toThrow(/model saved/);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("sanitizes refused provider bodies and never reflects the submitted API key", async () => {
    const fixture = await aiHttpFixture((_request, response) => {
      response.statusCode = 401;
      response.end('{"error":"private-api-key"}');
    });
    onTestFinished(fixture.close);
    const draft = validateAiConnection({
      ...aiConnectionDraft("byo-ai"),
      baseUrl: fixture.baseUrl,
      model: "test-model",
      apiKey: "private-api-key",
    });
    await expect(
      inferAiConnection(
        draft,
        { ...input, messages: [...input.messages] },
        fixture.transport,
        vi.fn(),
      ),
    ).rejects.toMatchObject({ code: "authentication" });
  });
});

describe("streaming AI families over independent HTTP", () => {
  it.each(contracts)(
    "decodes $family completion and text deltas",
    async (contract) => {
      const { request, result, chunks } = await exchange(contract, "sse");
      expect(chunks).toEqual(["Hello ", "world"]);
      expect(result.answer).toBe("Hello world");
      const body = JSON.parse(request.body);
      if (contract.family === "gemini_generate_content")
        expect(body).not.toHaveProperty("stream");
      else expect(body.stream).toBe(true);
    },
  );

  const partial = 'data: {"choices":[{"delta":{"content":"partial"}}]}\n\n';
  function sse(body: BodyInit) {
    return new Response(body, {
      headers: { "content-type": "text/event-stream" },
    });
  }
  function read(
    response: Response,
    onText: (text: string) => void = vi.fn(),
    signal = new AbortController().signal,
  ) {
    return readAiTextStream(response, "openai_chat", onText, vi.fn(), signal);
  }

  it("handles UTF-8 and CRLF split across arbitrary byte boundaries", async () => {
    const cancel = vi.spyOn(ReadableStreamDefaultReader.prototype, "cancel");
    const bytes = new TextEncoder().encode(
      'data: {"choices":[{"delta":{"content":"雪"}}]}\r\n\r\ndata: [DONE]\r\n\r\n',
    );
    const response = sse(
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
          controller.close();
        },
      }),
    );
    const chunks: string[] = [];
    expect(await read(response, (text) => chunks.push(text))).toBe("雪");
    expect(chunks).toEqual(["雪"]);
    expect(response.body?.locked).toBe(false);
    expect(cancel).not.toHaveBeenCalled();
  });

  it("refuses truncated streams instead of reporting the partial answer as complete", async () => {
    const cancel = vi.spyOn(ReadableStreamDefaultReader.prototype, "cancel");
    const response = sse(partial);
    await expect(read(response)).rejects.toMatchObject({ code: "response" });
    expect(response.body?.locked).toBe(false);
    expect(cancel).not.toHaveBeenCalled();
  });

  it("cancels a still-open SSE producer and preserves its consumer error when cancellation rejects", async () => {
    const initiating = new Error("Original stream consumer ended");
    const cancel = vi.fn(() => Promise.reject(new Error("Cancel failed")));
    const response = sse(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(partial));
        },
        cancel,
      }),
    );
    await expect(
      read(response, () => {
        throw initiating;
      }),
    ).rejects.toBe(initiating);
    expect(cancel).toHaveBeenCalledOnce();
    expect(response.body?.locked).toBe(false);
  });

  it("cancels a pending body read when the owning lease ends", async () => {
    const cancel = vi.fn();
    const response = sse(new ReadableStream<Uint8Array>({ cancel }));
    const lifetime = new AbortController();
    const pending = read(response, vi.fn(), lifetime.signal);
    lifetime.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(cancel).toHaveBeenCalledOnce();
  });
});
