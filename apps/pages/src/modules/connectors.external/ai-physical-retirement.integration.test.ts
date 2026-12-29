/** @vitest-environment jsdom */

import type { ServerResponse } from "node:http";
import { aiCompletionSeams } from "@opensesame/app-core/lib/ai-connections/http.js";
import { inferAiConnection } from "@opensesame/app-core/lib/ai-connections/inference.js";
import { aiConnectionDraft } from "@opensesame/app-core/lib/ai-connections/presets.js";
import {
  type CapturedAiRequest,
  aiHttpFixture,
} from "@opensesame/app-core/lib/ai-connections/protocol.test-support.js";
import {
  performSavedAiInference,
  saveAiConnection,
} from "@opensesame/app-core/lib/ai-connections/runtime.js";
import { inferStabilityAi } from "@opensesame/app-core/lib/ai-connections/stability-inference.js";
import { RASTER_FIXTURES } from "@opensesame/app-core/lib/ai-connections/stability-tls.test-support.js";
import { captureAiConnectionTransport } from "@opensesame/app-core/lib/ai-connections/transport.js";
import { approvedPlan } from "@opensesame/app-core/lib/capabilities/__tests__/plan-fixtures.js";
import { describeCapability } from "@opensesame/app-core/lib/capabilities/catalog.js";
import { createEgressPort } from "@opensesame/app-core/lib/capabilities/egress.js";
import {
  deferred,
  runtimeFixture,
} from "@opensesame/app-core/lib/secret-backends/runtime.test-support.js";
import { expect, it, onTestFinished } from "vitest";
import { createActivation } from "../activation.js";
import { createTestContext } from "../test-context.js";
import { bindAiConnectionRuntime } from "./ai-connection-runtime.js";

type Reply = { type: string; body: string; hold?: boolean };
async function physical(
  base: string,
  reply: (request: CapturedAiRequest) => Reply,
) {
  const observer = aiCompletionSeams.observe;
  const vault = await runtimeFixture();
  const origin = new URL(base).origin;
  let held: ServerResponse | undefined;
  let last: { response: Response; signal: AbortSignal } | undefined;
  const closed = deferred<void>();
  const headers = deferred<void>();
  const progress = deferred<void>();

  const http = await aiHttpFixture((request, response) => {
    const { type, body, hold } = reply(request);
    response.setHeader("content-type", type);
    if (!hold) {
      response.end(body);
      return;
    }
    held = response;
    response.on("close", () => {
      if (!response.writableEnded) closed.resolve();
    });
    response.write(body);
    progress.resolve();
  });
  const descriptor = describeCapability("connectors.external");
  if (!descriptor) throw new Error("External connector capability missing");
  const plan = approvedPlan(["connectors.external"]);
  const admitted = {
    ...plan,
    network: {
      ...plan.network,
      externalServices: "allow" as const,
      allowedServiceOrigins: [origin],
    },
  };
  const egress = createEgressPort({
    capability: descriptor,
    plan: () => admitted,
    allowedOrigins: [window.location.origin],
    async fetchImpl(input, init) {
      if (!init?.signal)
        throw new Error("Original physical Fetch signal missing");
      const url = new URL(String(input));
      expect(url.origin).toBe(origin);
      const local = new URL(http.baseUrl);
      url.protocol = local.protocol;
      url.host = local.host;
      const response = await fetch(url, init);
      last = { response, signal: init.signal };
      headers.resolve();
      return response;
    },
  });

  const ctx = { ...createTestContext().ctx, egress };
  const activation = createActivation(ctx, "connectors.external");
  bindAiConnectionRuntime(ctx, activation);
  onTestFinished(async () => {
    aiCompletionSeams.observe = observer;
    held?.destroy();
    activation.dispose();
    await http.close();
    await vault.close();
  });
  const caller = new AbortController();
  function captured() {
    if (!last) throw new Error("Actual response missing");
    return last;
  }
  async function expectClosed(aborted: boolean) {
    await closed.promise;
    expect(held?.writableEnded).toBe(false);
    if (!aborted) activation.dispose();
    expect(captured().signal.aborted).toBe(aborted);
  }
  async function abortHeld<T>(job: Promise<T>, ready = headers.promise) {
    const rejected = expect(job).rejects.toThrow();
    await progress.promise;
    await ready;
    caller.abort();
    await rejected;
    await expectClosed(true);
  }
  function expectRetired() {
    const { response, signal } = captured();
    expect(response.url).toContain("127.0.0.1:");
    expect(response.bodyUsed).toBe(true);
    expect(response.body?.locked).toBe(false);
    expect(signal.aborted).toBe(false);
    caller.abort();
    activation.dispose();
    expect(signal.aborted).toBe(false);
  }
  return {
    observer,
    activation,
    caller,
    abortHeld,
    captured,
    expectRetired,
    expectClosed,
  };
}

const imageEndpoint = "https://owned-image.example/custom/images";
const token = "private-image-retirement-key";
const reply = JSON.stringify({
  image: RASTER_FIXTURES.png,
  finish_reason: "SUCCESS",
  seed: 23,
});

async function image(
  mode: "complete" | "held" | "wrong-mime" | "oversized" = "complete",
) {
  const fixture = await physical(imageEndpoint, (request) => {
    expect(request.headers.authorization).toBe(`Bearer ${token}`);
    expect(request.path).toBe("/custom/images/generate/sd3");
    expect(request.headers["content-type"]).toContain(
      "multipart/form-data; boundary=",
    );

    const body =
      mode === "oversized"
        ? `"${"x".repeat(4 * 1024 * 1024)}`
        : reply.slice(0, 30);
    return {
      type: mode === "wrong-mime" ? "text/plain" : "application/json",
      hold: mode !== "complete",
      body: mode === "complete" ? reply : body,
    };
  });
  function invoke(signal?: AbortSignal) {
    const port = captureAiConnectionTransport();
    return inferStabilityAi(
      {
        providerId: "byo-ai",
        baseUrl: imageEndpoint,
        model: "custom-image-model",
        authentication: "api-key",
        apiKey: token,
      },
      {
        model: "custom-image-model",
        messages: [{ role: "user", content: "A small lighthouse" }],
      },
      port,
      () => port.assertCurrent(),
      { signal },
    );
  }

  return { ...fixture, invoke };
}

it("retires physical forwarding only after actual image JSON EOF and retains its decoded raster", async () => {
  const fixture = await image();
  const result = await fixture.invoke();
  expect(result.image.copyBytes()).toEqual(
    new Uint8Array(Buffer.from(RASTER_FIXTURES.png, "base64")),
  );
  fixture.expectRetired();
  expect(result.image.width).toBe(2);
  result.image.release();
});

it("closes the actual held image body immediately on caller abort", async () => {
  const fixture = await image("held");
  await fixture.abortHeld(fixture.invoke(fixture.caller.signal));
});

it.each(["wrong-mime", "oversized"] as const)(
  "retires %s refusal after closing the real held body",
  async (invalid) => {
    const fixture = await image(invalid);
    await expect(fixture.invoke()).rejects.toThrow();
    await fixture.expectClosed(false);
  },
);
const endpoint = "https://owned-ai.example/custom/v1";
const answer = "Actual completed stream";
const sse = `data: ${JSON.stringify({ choices: [{ delta: { content: answer } }] })}\n\ndata: [DONE]\n\n`;

const draft = () => ({
  ...aiConnectionDraft("byo-ai"),
  baseUrl: endpoint,
  model: "actual-model",
  apiKey: "private-sse-retirement-key",
});
const input = {
  model: "actual-model",
  messages: [{ role: "user" as const, content: "Question" }],
};
const stream = { type: "text/event-stream", body: sse };
async function savedStream(hold = false) {
  const fixture = await physical(endpoint, (request) =>
    JSON.parse(request.body).stream
      ? { ...stream, hold }
      : {
          type: "application/json",
          body: JSON.stringify({ choices: [{ message: { content: answer } }] }),
        },
  );
  const { connectionId } = await saveAiConnection(draft());
  const { signal } = fixture.caller;
  function infer(chunk: (text: string) => void) {
    return performSavedAiInference(
      connectionId,
      input,
      { signal, assertCurrent: () => signal.throwIfAborted() },
      chunk,
    );
  }
  return { ...fixture, connectionId, infer };
}

it("retires physical forwarding after real saved SSE EOF without replacing its Response", async () => {
  const fixture = await savedStream();
  const chunks: string[] = [];
  const result = await fixture.infer((text) => chunks.push(text));
  expect(result.answer).toBe(answer);
  expect(chunks).toEqual([answer]);
  fixture.expectRetired();
});

it("cancels a real held SSE body on caller withdrawal even after DONE was received", async () => {
  const fixture = await savedStream(true);
  const firstText = deferred<void>();
  await fixture.abortHeld(
    fixture.infer(() => firstText.resolve()),
    firstText.promise,
  );
});

it("closes a held wrong-content-type response without relying on outer vault abort", async () => {
  const fixture = await physical(endpoint, () => ({
    type: "application/json",
    body: sse,
    hold: true,
  }));
  const transport = captureAiConnectionTransport();
  const job = inferAiConnection(
    draft(),
    input,
    transport,
    () => transport.assertCurrent(),
    () => {},
  );
  await expect(job).rejects.toThrow("invalid or incomplete");
  await fixture.expectClosed(false);
});

it("keeps logical owner withdrawal authoritative after real SSE EOF retirement", async () => {
  const { activation, observer, captured, connectionId } = await savedStream();
  aiCompletionSeams.observe = (event) => {
    observer?.(event);
    if (event.phase === "body" && event.format === "sse") activation.dispose();
  };
  await expect(
    performSavedAiInference(connectionId, input, undefined, () => {}),
  ).rejects.toThrow();
  expect(captured().response.bodyUsed).toBe(true);
  expect(captured().signal.aborted).toBe(false);
});
