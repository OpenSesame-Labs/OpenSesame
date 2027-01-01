import { mkdtempDisposable, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import {
  BUNDLED_LOCAL_MODULE,
  type PasswordResetConfiguration,
  loadResetConfiguration,
} from "./password-reset-config.js";
import {
  bundledConfig,
  cleanupConfigDirs,
  configDir,
  resetContext,
} from "./password-reset-local-fixtures.js";
import type { PasswordResetCommand } from "./password-reset-parse.js";
import { loadResetEffects } from "./password-reset-runtime.js";

const ORIGIN = "https://accounts.example.test";

async function fixture() {
  const temp = await mkdtempDisposable(join(tmpdir(), "reset-config-"));
  onTestFinished(() => temp.remove());
  const directory = temp.path;
  await writeFile(
    join(directory, "recipe.json"),
    JSON.stringify({
      schemaVersion: 1,
      review: "approved",
      domain: "accounts.example.test",
      entryPath: "/reset",
      allowedOrigins: [ORIGIN],
      steps: [{ id: "open", primitive: "navigate", path: "/reset" }],
    }),
  );
  await writeFile(
    join(directory, "runtime.mjs"),
    `
    import { writeFile } from "node:fs/promises";
    export async function validatePasswordResetConfiguration(config) {
      if (config.runtime.model !== "decision-model" || config.runtime.maxSteps > 80)
        throw new Error("invalid model contract");
      await writeFile(new URL("./validated.txt", import.meta.url), config.runtime.model);
    }
    export function createPasswordResetEffects() {
      return {
        execute: async (step) => ({ stepId: step.id, outcome: "completed" }),
        backupCandidate: async () => {},
        verifyCandidate: async () => "verified",
        promoteCandidate: async () => {},
        compensate: async () => "compensated"
      };
    }
  `,
  );
  const command: PasswordResetCommand = {
    name: "password-reset",
    action: "configure",
    config: join(directory, "reset.json"),
    origin: ORIGIN,
    itemId: "item-1",
    recipe: "recipe.json",
    transport: "cdp",
    runtimeModule: "runtime.mjs",
    runtimeResource: "https://runtime.example.test",
    model: "decision-model",
    modelBaseURL: "https://model.example.test/v1",
    modelKeyEnv: "RESET_MODEL_KEY",
    browser: "/opt/user/agent-browser",
    maxSteps: 40,
    flags: { json: true },
  };
  return { validated: join(directory, "validated.txt"), command };
}

describe("password reset configuration", () => {
  it("runs the adapter's real config probe and persists only non-secret references", async () => {
    const { validated, command } = await fixture();
    const configured = await loadResetConfiguration(command);
    expect(configured.config.transport).toBe("cdp");
    expect(await readFile(validated, "utf8")).toBe("decision-model");
    const text = await readFile(command.config, "utf8");
    expect(text).toContain("RESET_MODEL_KEY");
    expect(text).not.toContain("secret-key");
    expect(text).not.toContain("OPENSESAME_LIVE_LINK");
    await expect(
      loadResetConfiguration({ ...command, action: "run" }),
    ).resolves.toMatchObject({ recipe: { review: "approved" } });
  });

  it("does not save configuration when validation fails", async () => {
    const { command } = await fixture();
    await expect(
      loadResetConfiguration({ ...command, model: "wrong-model" }),
    ).rejects.toThrow("invalid model contract");
    await expect(readFile(command.config, "utf8")).rejects.toMatchObject({
      code: "ENOENT",
    });
  });
});

describe("password reset runtime", () => {
  it("revalidates config and exchanges the approved AgentClient handle before loading effects", async () => {
    const { command, validated } = await fixture();
    const loaded = await loadResetConfiguration(command);
    await rm(validated);
    const { config, recipe } = loaded;
    const context = resetContext(config, recipe, "Bearer agent-capability");
    const run = {
      ...context.run,
      domain: recipe.domain,
      origin: config.origin,
    };
    const effects = await loadResetEffects({ ...context, run, loaded });
    expect(effects).toBeTypeOf("object");
    expect(context.agent.headers).toHaveBeenCalledWith(
      "https://runtime.example.test",
    );
    expect(await readFile(validated, "utf8")).toBe("decision-model");
  });
});

describe("bundled local runtime config", () => {
  async function prepare(
    patch: Partial<PasswordResetConfiguration> = {},
  ): Promise<PasswordResetCommand> {
    onTestFinished(cleanupConfigDirs);
    const directory = await configDir({ ...bundledConfig(), ...patch });
    return {
      name: "password-reset",
      action: "run",
      config: join(directory, "reset.json"),
      flags: { json: true },
    };
  }

  it("loads with no external module, model plane, or cloud account", async () => {
    const loaded = await loadResetConfiguration(await prepare());
    expect(loaded.config.runtime.module).toBe(BUNDLED_LOCAL_MODULE);
    expect(loaded.recipe.domain).toBe("127.0.0.1");
  });
  it("still refuses plain http for non-loopback origins", async () => {
    const origin = "http://accounts.example.test";
    const command = await prepare({ origin });
    await expect(loadResetConfiguration(command)).rejects.toThrow();
  });
  it("still requires the model plane for external runtime modules", async () => {
    const runtime = { module: "runtime.mjs", maxSteps: 40 };
    const command = await prepare({ origin: ORIGIN, runtime });
    await expect(loadResetConfiguration(command)).rejects.toThrow();
  });
});
