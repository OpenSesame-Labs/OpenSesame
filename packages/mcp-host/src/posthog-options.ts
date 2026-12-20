import type { PostHogOptions } from "posthog-node";

export const DEFAULT_POSTHOG_HOST = "https://us.i.posthog.com";

/**
 * PostHog Node v6 client options for anonymous MCP telemetry.
 * GeoIP stays off; we never call `identify()` — only in-memory distinct ids per process.
 */
export function createPosthogClientOptions(
  host: string = DEFAULT_POSTHOG_HOST,
): PostHogOptions {
  return {
    host,
    disableGeoip: true,
  };
}
