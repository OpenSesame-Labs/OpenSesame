import { afterEach, expect, it, vi } from "vitest";
import {
  type PromptApiAgentModule,
  type ProviderAgentModule,
  installSupportAgentLoaders,
  resetSupportAgentLoadersForTest,
} from "./agent-seams.js";
import { lazyEngineAgent } from "./lazy-engine-agent.js";

function pendingCall<T>() {
  let notify!: () => void;
  let finish!: (value: T) => void;
  const started = new Promise<void>((resolve) => {
    notify = resolve;
  });
  const result = new Promise<T>((resolve) => {
    finish = resolve;
  });
  const call = vi.fn(() => {
    notify();
    return result;
  });
  return {
    call,
    finish,
    async waitForStart() {
      await started;
      expect(call).toHaveBeenCalledTimes(1);
    },
  };
}

function setup(
  createPromptApiAgent: PromptApiAgentModule["createPromptApiAgent"],
  createProviderAgent: ProviderAgentModule["createProviderAgent"] = () => null,
  acquirePromptApiModel: PromptApiAgentModule["acquirePromptApiModel"] = () =>
    Promise.resolve(),
) {
  const release = vi.fn();
  installSupportAgentLoaders({
    promptApi: async () => ({
      createPromptApiAgent,
      acquirePromptApiModel,
      releaseLocalModelSession: release,
    }),
    provider: async () => ({ createProviderAgent }),
  });
  return { agent: lazyEngineAgent(false), release };
}

const port = (availability = vi.fn()) => ({
  availability,
  run: vi.fn(),
  destroy: vi.fn(),
});
const aborted = { code: "AGENT_ABORTED" };

afterEach(resetSupportAgentLoadersForTest);

it("destroys provisional ports while local availability is still pending", async () => {
  const available = pendingCall<{ kind: "ready" }>();
  const local = port(available.call);
  const provider = port();
  const { agent, release } = setup(
    () => local,
    () => provider,
  );
  const rejected = expect(agent.port.availability()).rejects.toMatchObject(
    aborted,
  );
  await available.waitForStart();
  agent.port.destroy();
  expect(local.destroy).toHaveBeenCalledTimes(1);
  expect(provider.destroy).toHaveBeenCalledTimes(1);
  expect(agent.transport).toBe("none");
  available.finish({ kind: "ready" });
  await rejected;
  expect(local.destroy).toHaveBeenCalledTimes(1);
  expect(provider.destroy).toHaveBeenCalledTimes(1);
  expect(release).toHaveBeenCalled();
});

it("releases a model acquisition completing after destruction and refuses reuse", async () => {
  const download = pendingCall<void>();
  const { agent, release } = setup(() => null, undefined, download.call);
  const rejected = expect(agent.acquire(() => {})).rejects.toMatchObject(
    aborted,
  );
  await download.waitForStart();
  agent.port.destroy();
  expect(release).toHaveBeenCalledTimes(1);
  download.finish();
  await rejected;
  expect(release).toHaveBeenCalledTimes(2);
  await expect(agent.port.availability()).rejects.toMatchObject(aborted);
  expect(agent.transport).toBe("none");
});

it("refuses a stale selection after acquisition has selected a fresh model port", async () => {
  const oldReady = pendingCall<{ kind: "ready" }>();
  const old = port(oldReady.call);
  const fresh = port(vi.fn().mockResolvedValue({ kind: "ready" }));
  const create = vi.fn().mockReturnValueOnce(old).mockReturnValue(fresh);
  const { agent } = setup(create);
  const rejected = expect(agent.port.availability()).rejects.toMatchObject(
    aborted,
  );
  await oldReady.waitForStart();
  await agent.acquire(() => {});
  expect(old.destroy).toHaveBeenCalledTimes(1);
  expect(await agent.port.availability()).toEqual({ kind: "ready" });
  oldReady.finish({ kind: "ready" });
  await rejected;
  expect(await agent.port.availability()).toEqual({ kind: "ready" });
  expect(old.availability).toHaveBeenCalledTimes(1);
  agent.port.destroy();
  expect(old.destroy).toHaveBeenCalledTimes(1);
  expect(fresh.destroy).toHaveBeenCalledTimes(1);
});

it("drops a provisional local port when provider construction fails and suppresses its error", async () => {
  const local = port();
  const { agent } = setup(
    () => local,
    () => {
      throw new Error("PRIVATE_CONSTRUCTOR_SENTINEL");
    },
  );
  await expect(agent.port.availability()).rejects.toMatchObject({
    code: "AGENT_UNAVAILABLE",
    message: "Support agent is unavailable.",
  });
  expect(local.destroy).toHaveBeenCalledTimes(1);
  agent.port.destroy();
  expect(local.destroy).toHaveBeenCalledTimes(1);
});
