import { aiConnectionDraft } from "@opensesame/app-core/lib/ai-connections/presets.js";
import { saveAiConnection } from "@opensesame/app-core/lib/ai-connections/runtime.js";
import { bindAiConnectionTransport } from "@opensesame/app-core/lib/ai-connections/transport.js";
import { performHostedInference } from "@opensesame/app-core/lib/hosted-inference.js";
import {
  modelMemoryBackend,
  saveModelFixture,
} from "@opensesame/app-core/lib/hosted-model.test-support.js";
import { hostedModelAuthority } from "@opensesame/app-core/lib/hosted-model-authority.js";
import { bindNativeProviderTransport } from "@opensesame/app-core/lib/native-connector-transport.js";
import { runtimeFixture } from "@opensesame/app-core/lib/secret-backends/runtime.test-support.js";
import {
  type TestContext,
  afterEach,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { createActivation } from "../activation.js";
import { createTestContext } from "../test-context.js";
import {
  closeGenuineRuntimeFixture,
  genuineRuntimeFixture,
} from "./genuine-runtime.test-support.js";
import { connectionFacts } from "./native-model-keys-runtime.js";
import { bindNativeModelRuntime } from "./native-model-runtime.js";
import { bindNativeRuntime } from "./native-runtime.js";

const releases: (() => void)[] = [];
afterEach(() => {
  while (releases.length) releases.pop()?.();
});
async function prepareHosted({ onTestFinished }: TestContext) {
  await genuineRuntimeFixture();
  onTestFinished(async () => {
    await closeGenuineRuntimeFixture();
    vi.restoreAllMocks();
  });
  modelMemoryBackend(false);
  await saveModelFixture("openai");
}
function activate(answer: string) {
  const t = createTestContext();
  const fetcher = vi.fn<typeof t.ctx.egress.fetch>(async () =>
    Response.json({ choices: [{ message: { content: answer } }] }),
  );
  const ctx = { ...t.ctx, egress: { ...t.ctx.egress, fetch: fetcher } };
  const activation = createActivation(ctx, "connectors.external");
  bindNativeRuntime(ctx, activation);
  bindNativeModelRuntime(activation);
  releases.push(activation.dispose);
  return { activation, fetcher };
}
it("uses captured connector egress rather than a caller-provided fetch and clears authority on disposal", async (context) => {
  await prepareHosted(context);
  const { activation, fetcher } = activate("Actual provider answer");
  const injected = vi.fn<typeof fetch>();
  const result = await performHostedInference(
    "openai",
    {
      model: "gpt-4o",
      messages: [{ role: "user", content: "Where is Lock?" }],
      maxOutputTokens: 100,
    },
    {
      fetch: injected,
      assertCurrent() {},
      signal: new AbortController().signal,
    },
  );
  expect(result.answer).toBe("Actual provider answer");
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(injected).not.toHaveBeenCalled();
  expect(fetcher.mock.calls[0]?.[2]?.capability).toBe("connectors.external");
  const captured = hostedModelAuthority();
  expect(captured).not.toBeNull();
  activation.dispose();
  expect(hostedModelAuthority()).toBeNull();
  expect(() => captured?.assertCurrent()).toThrow();
});
it("an older activation cannot remove a newer model authority", async (context) => {
  await prepareHosted(context);
  const first = activate("First answer");
  const second = activate("Second answer");
  const current = hostedModelAuthority();
  first.activation.dispose();
  expect(hostedModelAuthority()).toBe(current);
  expect(current?.connections()).toEqual([
    expect.objectContaining({ providerId: "openai", status: "connected" }),
  ]);
  second.activation.dispose();
  expect(hostedModelAuthority()).toBeNull();
});

it.each(["openai_chat", "openai_responses"] as const)(
  "does not lend a saved custom %s vault token to the compiled vendor broker",
  async (family) => {
    const fixture = await runtimeFixture();
    onTestFinished(() => fixture.close());
    const fetcher = vi.fn<typeof fetch>(async (input) =>
      String(input).endsWith("/responses")
        ? Response.json({
            status: "completed",
            output: [
              {
                type: "message",
                content: [{ type: "output_text", text: "OK" }],
              },
            ],
          })
        : Response.json({ choices: [{ message: { content: "OK" } }] }),
    );
    const lifetime = new AbortController();
    const transport = {
      fetch: fetcher,
      assertCurrent: vi.fn(),
      signal: lifetime.signal,
    };
    releases.push(bindAiConnectionTransport(transport));
    releases.push(bindNativeProviderTransport(transport));
    const ctx = createTestContext().ctx;
    const activation = createActivation(ctx, "connectors.external");
    bindNativeModelRuntime(activation);
    releases.push(activation.dispose);
    const saved = await saveAiConnection({
      ...aiConnectionDraft("openai"),
      family,
      baseUrl: "https://custom-ai.example/mounted/v1",
      model: "fixture-model",
      apiKey: "vault-bound-private-token",
    });
    expect(saved.status).toBe("connected");
    expect(connectionFacts(saved.connectionId)).toBeNull();
    fetcher.mockClear();
    const authority = hostedModelAuthority();
    if (!authority) throw new Error("Missing captured model authority");
    await expect(async () =>
      authority.execute(
        saved.connectionId,
        {
          providerId: "openai",
          operationId: "model.inference",
          method: "POST",
          origin: "https://api.openai.com",
          path: "/v1/chat/completions",
        },
        {
          model: "fixture-model",
          messages: [{ role: "user", content: "forbidden delegation" }],
        },
        (body) => body,
        transport,
      ),
    ).rejects.toThrow(/delegat|canonical|protocol|configured/i);
    expect(fetcher).not.toHaveBeenCalled();
  },
);
