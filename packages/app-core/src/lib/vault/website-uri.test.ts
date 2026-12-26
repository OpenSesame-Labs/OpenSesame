import { describe, expect, it } from "vitest";
import { normalizeWebsiteUri } from "./website-uri.js";

describe("normalizeWebsiteUri", () => {
  it.each([
    ["Https:Amazon.com", "https://amazon.com"],
    ["amazon.com", "https://amazon.com"],
    ["https://www.Example.com/path", "https://example.com/path"],
    ["", ""],
  ])("normalises %j to %j", (input, expected) => {
    expect(normalizeWebsiteUri(input)).toBe(expected);
  });
});
