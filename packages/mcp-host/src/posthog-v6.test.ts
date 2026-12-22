import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { EventMessage } from "posthog-node";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_POSTHOG_HOST,
  createPosthogClientOptions,
} from "./posthog-options.js";

const nodeModules = join(
  fileURLToPath(new URL(".", import.meta.url)),
  "../../../node_modules",
);
const posthogNodeRoot = join(nodeModules, "posthog-node");

describe("posthog-node v6 API shapes", () => {
  it("builds client options accepted by PostHog v6", () => {
    const defaults = createPosthogClientOptions();
    expect(defaults.host).toBe(DEFAULT_POSTHOG_HOST);
    expect(defaults.disableGeoip).toBe(true);

    const custom = createPosthogClientOptions("https://eu.i.posthog.com");
    expect(custom.host).toBe("https://eu.i.posthog.com");
    expect(custom.disableGeoip).toBe(true);
  });

  it("documents posthog-node 6.9.2 default analytics capture v1 path", () => {
    const typesSource = readFileSync(
      join(nodeModules, "@posthog/core/dist/capture-v1/types.js"),
      "utf8",
    );
    expect(typesSource).toContain("/i/v1/analytics/events");
    const clientSource = readFileSync(
      join(posthogNodeRoot, "dist/client.js"),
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
