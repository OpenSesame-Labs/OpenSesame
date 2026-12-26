import { describe, expect, it } from "vitest";
import { normalizeWebsiteUri } from "./website-uri.js";

describe("normalizeWebsiteUri", () => {
  it.each([
    ["Https:Amazon.com", "https://amazon.com"],
    ["amazon.com", "https://amazon.com"],
    ["https://www.Example.com/path", "https://example.com/path"],
    ["https://www.com", "https://www.com"],
    ["", ""],
    ["example.com:8080", "https://example.com:8080"],
    ["localhost:3000", "https://localhost:3000"],
    ["example.com:443", "https://example.com"],
    ["http://example.com:80/a", "http://example.com/a"],
    ["http://example.com:443", "http://example.com:443"],
    ["127.0.0.1:8080", "https://127.0.0.1:8080"],
    ["https://[::1]:8080/a", "https://[::1]:8080/a"],
    ["[::1]:8080/a", "https://[::1]:8080/a"],
    ["https://[::1]:443/a", "https://[::1]/a"],
    ["http://[::1]:80/a", "http://[::1]/a"],
    ["https://[2001:DB8::1]/path", "https://[2001:db8::1]/path"],
    ["https://[2001:db8::1]:8443/a", "https://[2001:db8::1]:8443/a"],
    ["https://[", "https://["],
    ["https://user:pass@[::1]:8080/a", "https://[::1]:8080/a"],
    ["user:pass@host", "https://host"],
    ["user:pass@example.com", "https://example.com"],
    ["user:pass@www.Example.com:8443/docs", "https://example.com:8443/docs"],
    ["https://user:pass@www.Example.com/a", "https://example.com/a"],
    ["https://example.com/my path", "https://example.com/my%20path"],
    ["example.com/my path", "https://example.com/my%20path"],
    ["https://example.com/my  path", "https://example.com/my%20%20path"],
    [
      "https://example.com/search?q=hello world#my id",
      "https://example.com/search?q=hello%20world#my%20id",
    ],
    ["https://example.com/my%20path", "https://example.com/my%20path"],
    ["https://example .com/my path", "https://example.com/my%20path"],
    ["javascript:alert(1)", "javascript:alert(1)"],
    ["data:text/html,hi", "data:text/html,hi"],
    ["mailto:ada@example.com", "mailto:ada@example.com"],
    ["ftp://example.com/file", "ftp://example.com/file"],
    ["*", "*"],
    ["*.example.com", "*.example.com"],
    ["https://*.example.com/a", "https://*.example.com/a"],
  ])("normalises %j to %j", (input, expected) => {
    expect(normalizeWebsiteUri(input)).toBe(expected);
  });
});
