import { describe, expect, it } from "vitest";
import { isRefusedPlan } from "./connect-plan.js";
import {
  type ConnectorCardActionContext,
  connectorCardAction,
} from "./connector-action-capability.js";

function action(id: string, context: Partial<ConnectorCardActionContext> = {}) {
  return connectorCardAction({ id }, { routes: [], now: 1, ...context });
}

it("opens a compiled configuration route without promoting a saved draft to verified", () => {
  const connection = {
    providerId: "resend",
    connectionId: "saved-draft",
    status: "active" as const,
  };
  const oauth = {
    method: "oauth",
    available: false,
    configurable: true,
  } as const;
  const routes = [oauth];
  expect(action("resend", { routes })).toMatchObject({
    kind: "connect",
    method: "oauth",
  });
  expect(action("resend", { routes, connection })).toMatchObject({
    kind: "resume",
  });
  expect(
    action("resend", { routes: [{ ...oauth, configurable: false }] }),
  ).toMatchObject({ kind: "unavailable" });
  expect(isRefusedPlan("agentcard")).toBe(false);
  expect(
    action("agentcard", { routes: [{ ...oauth, method: "api-key" }] }),
  ).toMatchObject({ kind: "connect", method: "api-key" });
  expect(action("unknown-provider")).toMatchObject({ kind: "unavailable" });
});

describe("why a card is unavailable", () => {
  it("names why a card is unavailable only when its owner can say, and calls a companion a desktop app only then", () => {
    expect(action("datadog", { unavailableKind: "refuses-browser" })).toEqual({
      kind: "unavailable",
      glyph: "blocked",
      reason: "refuses-browser",
    });
    expect(
      action("keychain", {
        nativeRequired: true,
        unavailableKind: "companion",
      }),
    ).toEqual({
      kind: "native",
      glyph: "computer",
      reason: "companion",
    });
  });
});
