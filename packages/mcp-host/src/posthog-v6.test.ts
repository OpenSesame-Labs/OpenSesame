import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { EventMessage } from "posthog-node";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_POSTHOG_HOST,
  createPosthogClientOptions,
} from "./posthog-options.js";

// Resolve what this package loads, wherever the installer placed it.
const clientEntry = createRequire(import.meta.url).resolve("posthog-node");
const captureV1 = dirname(
  createRequire(clientEntry).resolve("@posthog/core/capture-v1"),
);

describe("posthog-node v6 API shapes", () => {
  it("builds client options accepted by PostHog v6", () => {
    const defaults = createPosthogClientOptions();
    expect(defaults.host).toBe(DEFAULT_POSTHOG_HOST);
    expect(defaults.disableGeoip).toBe(true);

    const custom = createPosthogClientOptions("https://eu.i.posthog.com");
    expect(custom.host).toBe("https://eu.i.posthog.com");
    expect(custom.disableGeoip).toBe(true);
  });

  it("sends through the default analytics capture v1 path", () => {
    const typesSource = readFileSync(join(captureV1, "types.js"), "utf8");
    expect(typesSource).toContain("/i/v1/analytics/events");
    const clientSource = readFileSync(
      join(dirname(clientEntry), "../client.js"),
      "utf8",
    );
    expect(clientSource).toContain('require("@posthog/core/capture-v1")');
    expect(clientSource).toMatch(/Capture always uses capture v1/);
  });

  it("keeps mcp_tool_call capture payloads compatible with EventMessage", () => {
    const payload: EventMessage = {
      distinctId: "00000000-0000-4000-8000-000000000000",
      event: "mcp_tool_call",
      properties: {
        tool: "host_ready",
        duration_ms: 42,
        outcome: "ok",
        client: "claude-code",
      },
    };
    expect(payload.event).toBe("mcp_tool_call");
  });
});
