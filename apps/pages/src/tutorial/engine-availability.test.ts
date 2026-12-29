/** @vitest-environment jsdom */

/**
 * A gate's engine asks no agent for anything (ADR 0166): nothing can answer
 * from a model and nothing can leave the device, whatever capabilities the
 * installation has approved.
 */

import type {
  SupportAgentAvailability,
  SupportAgentPort,
} from "@opensesame/support-agent";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  installSupportAgentLoaders,
  resetSupportAgentLoadersForTest,
} from "./agent-seams.js";
import { loadBrowserEngine } from "./engine.js";

import { refreshEngineAvailability } from "./refresh-engine.js";
import { deferred } from "./session-controller.queue-resume.test-support.js";

afterEach(resetSupportAgentLoadersForTest);

async function openEngine(route = "/unlock/door", offline = false) {
  const engine = await loadBrowserEngine(
    {
      navigate: () => {},
      currentRoute: () => route,
      observeRoute: async () => {},
    },
    { offline },
  );
  onTestFinished(() => engine.destroy());
  return engine;
}

function promptModule(local: SupportAgentPort | null = null) {
  return {
    createPromptApiAgent: () => local,
    acquirePromptApiModel: async () => {},
    releaseLocalModelSession: () => {},
  };
}

function spies() {
  const promptApi = vi.fn(async () => promptModule());
  const provider = vi.fn(async () => ({ createProviderAgent: () => null }));
  const agUi = vi.fn(async () => ({ createAgUiAgent: () => null }));
  installSupportAgentLoaders({ promptApi, provider, agUi });
  return { promptApi, provider, agUi };
}

function guide(message: string) {
  return ["guide/1", 'goal "gate.front-door"', `say "${message}"`, "end"].join(
    "\n",
  );
}

describe("the offline engine a gate is built with", () => {
  it("asks no agent loader for anything, and answers from nowhere", async () => {
    const seen = spies();
    const engine = await openEngine("/unlock/door", true);
    expect(seen.promptApi).not.toHaveBeenCalled();
    expect(seen.provider).not.toHaveBeenCalled();
    expect(seen.agUi).not.toHaveBeenCalled();
    expect(engine.transport).toBe("none");
    expect(engine.warning).toBeNull();
    expect(await engine.session.availability()).toEqual({
      kind: "unavailable",
      reason: "no_local_model",
    });
  });

  it("is still the engine that compiles and runs an authored tour", async () => {
    spies();
    const engine = await openEngine("/unlock/door", true);
    const program = engine.compileAuthored(
      guide("Nothing here asks who you are."),
    );
    expect(program).not.toBeNull();
  });

  it("loads shell agents only when their actual availability is requested", async () => {
    const seen = spies();
    const engine = await openEngine();
    expect(seen.promptApi).not.toHaveBeenCalled();
    await engine.session.availability();
    expect(seen.promptApi).toHaveBeenCalled();
    expect(seen.provider).toHaveBeenCalled();
  });
  it("compiles and runs an authored guide while an optional agent loader is pending", async () => {
    const never = new Promise<never>(() => {});
    const promptApi = vi.fn(() => never);
    installSupportAgentLoaders({ promptApi });
    const engine = await openEngine();
    void engine.session.availability();
    const program = engine.compileAuthored(
      guide("Written help needs no model."),
    );
    expect(program).not.toBeNull();
    if (!program) throw new Error("Authored guide failed to compile");
    const running = engine.runGuide(program, "authored");
    expect(engine.transport).toBe("none");
    expect(promptApi).toHaveBeenCalledTimes(1);
    engine.cancelGuide("user");
    expect((await running).kind).toBe("cancelled");
  });
});

async function refresh() {
  const engine = await openEngine("/vault");
  const failed = vi.fn();
  const publish = vi.fn();
  const refreshing = refreshEngineAvailability(
    async () => engine,
    () => engine,
    publish,
    failed,
  );
  return { engine, failed, publish, refreshing };
}

it("ignores a superseded availability read after a successful model acquisition", async () => {
  const started = deferred<void>();
  const waiting = deferred<SupportAgentAvailability>();
  const availability = vi.fn(() => {
    started.resolve();
    return waiting.promise;
  });
  const local = { availability, run: vi.fn(), destroy: vi.fn() };
  installSupportAgentLoaders({ promptApi: async () => promptModule(local) });
  const { engine, failed, publish, refreshing } = await refresh();
  await started.promise;
  expect(availability).toHaveBeenCalledTimes(1);
  expect(await engine.acquire(() => {})).toEqual({ kind: "acquired" });
  waiting.resolve({ kind: "ready" });
  await refreshing;
  expect(failed).not.toHaveBeenCalled();
  expect(publish).not.toHaveBeenCalled();
});

it("reports a genuine loader failure without publishing its private details", async () => {
  installSupportAgentLoaders({
    promptApi: () => Promise.reject(new Error("PRIVATE_LOADER_SENTINEL")),
  });
  const { failed, publish, refreshing } = await refresh();
  await refreshing;
  expect(failed).toHaveBeenCalledExactlyOnceWith();
  expect(publish).not.toHaveBeenCalled();
});
