/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({ online: true }));

import { isOnline as deviceOnline } from "./connectivity.js";
import {
  type FailureClass,
  classifyResponse,
  classifyThrown,
  failureLabel,
  failureSentence,
  probeFailureSeams,
} from "./probe-failure.js";

const { isOnline: installed } = probeFailureSeams;
const isOnline = vi.fn(() => env.online);
probeFailureSeams.isOnline = isOnline;

const ALL: FailureClass[] = [
  "offline",
  "timeout",
  "unreachable",
  "rejected",
  "server-error",
  "not-opensesame",
];

afterEach(() => {
  env.online = true;
});

it("asks the device whether it has a network unless told otherwise", () => {
  expect(installed).toBe(deviceOnline);
});

describe("classifyThrown", () => {
  const timedOut = () =>
    new DOMException("Timed out after 4000ms", "TimeoutError");
  function check(
    expected: FailureClass,
    ...errors: (Error | string | null | undefined | { message: string })[]
  ) {
    for (const error of errors) expect(classifyThrown(error)).toBe(expected);
  }
  it("calls anything offline when the browser says there is no network", () => {
    // Offline takes priority over a timeout diagnosis.
    env.online = false;
    check("offline", timedOut(), new TypeError("Failed to fetch"));
  });
  it("recognises our own abort timer, under either DOMException name", () => {
    check("timeout", timedOut(), new DOMException("aborted", "AbortError"));
  });
  it("recognises a timeout reported as a plain Error", () => {
    check(
      "timeout",
      new Error("Request timed out after 4000ms"),
      new Error("TIMED OUT"),
    );
  });
  it("does not mistake an unrelated DOMException for a timeout", () => {
    check("unreachable", new DOMException("nope", "NotAllowedError"));
  });
  it("buckets everything a browser refuses to distinguish", () => {
    // Browsers report DNS, TLS and CORS failures as opaque TypeErrors.
    check(
      "unreachable",
      new TypeError("Failed to fetch"),
      new TypeError("NetworkError"),
    );
  });
  it("survives being handed something that is not an Error at all", () => {
    check("unreachable", "nope", null, undefined, { message: "timed out" });
  });
});

describe("classifyResponse", () => {
  it.each([
    ["separates credentials from connectivity", "rejected", [401, 403]],
    [
      "treats every 5xx as the service's own failure",
      "server-error",
      [500, 502, 503, 504, 599],
    ],
    [
      "reads any other answer as the wrong service listening",
      "not-opensesame",
      [200, 204, 301, 400, 404, 418, 429],
    ],
  ] as const)("%s", (_, expected, statuses) => {
    for (const status of statuses)
      expect(classifyResponse(status)).toBe(expected);
  });
});

function expectDistinct(render: (failure: FailureClass) => string) {
  expect(new Set(ALL.map(render)).size).toBe(ALL.length);
}

describe("failureSentence", () => {
  it.each(ALL)("gives %s a sentence of its own", (failure) => {
    const sentence = failureSentence(failure, "Host");
    expect(sentence.length).toBeGreaterThan(0);
    expect(sentence.trim()).toBe(sentence);
    expect(sentence.endsWith(".")).toBe(true);
  });

  it("names the thing it is talking about, except when offline", () => {
    for (const failure of ALL) {
      const sentence = failureSentence(failure, "Identity");
      if (failure === "offline") {
        // Offline is about this device, so naming an endpoint would mislead.
        expect(sentence).not.toContain("Identity");
      } else {
        expect(sentence).toContain("Identity");
      }
    }
  });

  it("says something different for every class", () => {
    expectDistinct((failure) => failureSentence(failure, "Host"));
  });
});

describe("failureLabel", () => {
  const address = "127.0.0.1:18787";
  it.each(ALL)("gives %s a short label of its own", (failure) => {
    expect(failureLabel(failure, address).length).toBeGreaterThan(0);
  });

  it("carries the address, except when offline", () => {
    for (const failure of ALL) {
      const label = failureLabel(failure, address);
      if (failure === "offline") {
        expect(label).toBe("Offline");
      } else {
        expect(label).toContain(address);
      }
    }
  });

  it("stays short enough for the line under a connector name", () => {
    for (const failure of ALL) {
      expect(failureLabel(failure, "box.tailnet.ts.net").length).toBeLessThan(
        48,
      );
    }
  });

  it("says something different for every class", () => {
    expectDistinct((failure) => failureLabel(failure, "host:1"));
  });
});
