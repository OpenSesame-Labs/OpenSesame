import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isCliAppApprovalBlocked } from "@opensesame/app-core/lib/cli-app-integration/policy-runtime.js";
import { describe, expect, it, vi } from "vitest";
import type { CliAppIntegrationPort } from "./cli-app-integration-client.js";
import { parseArgs } from "./parse.js";
import { runCli } from "./run.js";

const approveAppIntegration: CliAppIntegrationPort = {
  ensureReveal: async () => "approve",
};

async function withTerminal<T>(body: () => Promise<T>): Promise<T> {
  const streams = [process.stdin, process.stdout].map((stream) => ({
    stream,
    original: Object.getOwnPropertyDescriptor(stream, "isTTY"),
  }));
  try {
    for (const { stream } of streams)
      Object.defineProperty(stream, "isTTY", {
        value: true,
        configurable: true,
      });
    return await body();
  } finally {
    for (const { stream, original } of streams) {
      if (original) Object.defineProperty(stream, "isTTY", original);
      else Reflect.deleteProperty(stream, "isTTY");
    }
  }
}

describe("password-agent CLI", () => {
  it("preserves child flags after the separator", () => {
    const args = [
      "--env",
      "TOKEN=op://v/i/f",
      "--",
      "node",
      "--json",
      "--api",
      "literal",
    ];
    expect(parseArgs(["run", ...args])).toMatchObject({
      name: "parity",
      verb: "run",
      args,
      flags: { json: false },
    });
  });
  it("returns metadata without field values", async () => {
    const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    const item = {
      id: "a".repeat(26),
      title: "OpenAI",
      category: "API_CREDENTIAL",
      vault: { id: "b".repeat(26), name: "Automation" },
    };
    const invoke = vi.fn(async (args: readonly string[]) =>
      args.includes("list")
        ? JSON.stringify([item])
        : JSON.stringify({
            ...item,
            fields: [
              {
                id: "credential",
                type: "CONCEALED",
                reference: "op://v/i/credential",
                value: "secret-canary",
              },
            ],
          }),
    );
    try {
      expect(
        await runCli(["find", "openai", "--desktop"], {
          parityPort: { invoke },
          appIntegration: approveAppIntegration,
        }),
      ).toBe(0);
      const output = stdout.mock.calls.map(([value]) => String(value)).join("");
      expect(output).toContain("op://v/i/credential");
      expect(output).not.toContain("secret-canary");
      expect(invoke).toHaveBeenCalledTimes(2);
    } finally {
      stdout.mockRestore();
    }
  });
  it("reveals only through the human reveal gate", async () => {
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const invoke = vi.fn(async () => "secret-canary");
    try {
      const code = await withTerminal(() =>
        runCli(["reveal", "op://v/i/f", "--desktop", "--reveal"], {
          parityPort: { invoke },
          appIntegration: approveAppIntegration,
        }),
      );
      if (isCliAppApprovalBlocked()) {
        expect(code).toBe(1);
        expect(invoke).not.toHaveBeenCalled();
        expect(
          stderr.mock.calls.map(([value]) => String(value)).join(""),
        ).toContain("temporarily unavailable");
        return;
      }
      expect(code).toBe(0);
      expect(invoke).toHaveBeenCalled();
      const err = stderr.mock.calls.map(([value]) => String(value)).join("");
      expect(err).toContain('"lane":"reveal"');
    } finally {
      stderr.mockRestore();
    }
  });
  it("refuses retired env resolve for a person at a terminal without touching the provider", async () => {
    const directory = await mkdtemp(join(tmpdir(), "opensesame-reveal-"));
    const template = join(directory, "input.env");
    const output = join(directory, "output.env");
    await writeFile(template, "TOKEN=op://v/i/f\n");
    await writeFile(output, "preserved");
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const invoke = vi.fn(async () => "malformed-secret-canary");
    try {
      expect(
        await withTerminal(() =>
          runCli(
            [
              "env",
              "resolve",
              template,
              "--output",
              output,
              "--desktop",
              "--reveal",
            ],
            { parityPort: { invoke }, appIntegration: approveAppIntegration },
          ),
        ),
      ).toBe(1);
      const err = stderr.mock.calls.map(([value]) => String(value)).join("");
      expect(err).toContain("env resolve is retired");
      expect(err).not.toContain("malformed-secret-canary");
      expect(await readFile(output, "utf8")).toBe("preserved");
      expect(invoke).not.toHaveBeenCalled();
    } finally {
      stderr.mockRestore();
      await rm(directory, { recursive: true, force: true });
    }
  });
  it("validates source selection before reading or writing", async () => {
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const privateInput = vi.fn(async () => "never");
    const invoke = vi.fn(async () => "never");
    try {
      expect(
        await runCli(
          [
            "create",
            "api-credential",
            "--title",
            "Example",
            "--vault",
            "Automation",
            "--stdin",
            "--clipboard",
          ],
          { parityPort: { invoke }, privateInput },
        ),
      ).toBe(1);
      expect(privateInput).not.toHaveBeenCalled();
      expect(invoke).not.toHaveBeenCalled();
    } finally {
      stderr.mockRestore();
    }
  });
});

describe("os:// references in the CLI run lane", () => {
  it("gates a child with os:// env values and mounts", async () => {
    const readLocal = vi.fn(async (reference: string) =>
      reference.endsWith("/cert") ? "pem-bytes" : "local-value",
    );
    const runWithValues = vi.fn(async () => 0);
    const code = await runCli(
      [
        "run",
        "--env",
        "API=os://personal/item-1/apiKey",
        "--mount",
        "CERT_FILE=os://personal/item-1/cert",
        "--",
        "node",
        "app.js",
      ],
      {
        parityPort: {
          invoke: vi.fn(async () => ""),
          readLocal,
          runWithValues,
        },
        appIntegration: approveAppIntegration,
      },
    );
    if (isCliAppApprovalBlocked()) {
      expect(code).toBe(1);
      expect(readLocal).not.toHaveBeenCalled();
      expect(runWithValues).not.toHaveBeenCalled();
      return;
    }
    expect(code).toBe(0);
    expect(readLocal).toHaveBeenCalledWith("os://personal/item-1/apiKey");
    expect(readLocal).toHaveBeenCalledWith("os://personal/item-1/cert");
    expect(runWithValues).toHaveBeenCalledWith(
      ["node", "app.js"],
      { API: "local-value" },
      [{ name: "CERT_FILE", value: "pem-bytes" }],
      ["local-value", "pem-bytes"],
    );
  });

  it("gates reading an os:// reference for a human at a terminal", async () => {
    const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    const readLocal = vi.fn(async () => "local-value\n");
    try {
      const code = await withTerminal(() =>
        runCli(["reveal", "os://personal/item-1/apiKey", "--reveal"], {
          parityPort: {
            invoke: vi.fn(async () => ""),
            readLocal,
          },
          appIntegration: approveAppIntegration,
        }),
      );
      if (isCliAppApprovalBlocked()) {
        expect(code).toBe(1);
        expect(readLocal).not.toHaveBeenCalled();
        expect(
          stdout.mock.calls.map(([value]) => String(value)).join(""),
        ).not.toContain("local-value");
        return;
      }
      expect(code).toBe(0);
      expect(readLocal).toHaveBeenCalledWith("os://personal/item-1/apiKey");
      const out = stdout.mock.calls.map(([value]) => String(value)).join("");
      expect(out).toContain("local-value");
    } finally {
      stdout.mockRestore();
    }
  });
});
