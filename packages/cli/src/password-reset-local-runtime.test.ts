import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  BUNDLED_LOCAL_MODULE,
  loadResetConfiguration,
} from "./password-reset-config.js";
import {
  bundledConfig,
  cleanupConfigDirs,
  configDir,
} from "./password-reset-local-fixtures.js";
import type { PasswordResetCommand } from "./password-reset-parse.js";

afterEach(cleanupConfigDirs);

describe("bundled local runtime config", () => {
  it("loads with no external module, model plane, or cloud account", async () => {
    const directory = await configDir(bundledConfig());
    const command: PasswordResetCommand = {
      name: "password-reset",
      action: "run",
      config: join(directory, "reset.json"),
      flags: { json: true },
    };
    const loaded = await loadResetConfiguration(command);
    expect(loaded.config.runtime.module).toBe(BUNDLED_LOCAL_MODULE);
    expect(loaded.recipe.domain).toBe("127.0.0.1");
  });

  it("still refuses plain http for non-loopback origins", async () => {
    const config = {
      ...bundledConfig(),
      origin: "http://accounts.example.test",
    };
    const directory = await configDir(config);
    const command: PasswordResetCommand = {
      name: "password-reset",
      action: "run",
      config: join(directory, "reset.json"),
      flags: { json: true },
    };
    await expect(loadResetConfiguration(command)).rejects.toThrow();
  });

  it("still requires the model plane for external runtime modules", async () => {
    const config = {
      ...bundledConfig(),
      origin: "https://accounts.example.test",
      runtime: { module: "runtime.mjs", maxSteps: 40 },
    };
    const directory = await configDir(config);
    const command: PasswordResetCommand = {
      name: "password-reset",
      action: "run",
      config: join(directory, "reset.json"),
      flags: { json: true },
    };
    await expect(loadResetConfiguration(command)).rejects.toThrow();
  });
});
