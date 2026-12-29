import type { CapabilityState } from "@opensesame/capability-composition";
import { describe, expect, it } from "vitest";
import { capabilityStatus } from "./status.js";

function core(approved: boolean): CapabilityState {
  return {
    id: "identity.local-iam",
    tier: "core",
    distributed: true,
    permitted: approved,
    required: false,
    selected: approved,
    dependencyOf: [],
    runtimeSupported: true,
    missingEnvironments: [],
    approved,
    restartRequired: false,
    reasons: approved ? ["CORE"] : ["PROHIBITED_BY_INSTANCE"],
  };
}

describe("capabilityStatus of an always-on capability (ADR 0142)", () => {
  it("reads always on while it runs", () => {
    expect(capabilityStatus(core(true), undefined)).toEqual({
      tone: "ok",
      label: "always on",
    });
  });

  it("reads turned off by your administrator once a policy prohibits it", () => {
    expect(capabilityStatus(core(false), undefined)).toEqual({
      tone: "err",
      label: "turned off by your administrator",
    });
  });
});

function optional(
  reasons: CapabilityState["reasons"],
  approved: boolean,
): CapabilityState {
  return {
    ...core(approved),
    id: "agents.webmcp",
    tier: "optional",
    permitted: true,
    selected: true,
    reasons,
  };
}

describe("capabilityStatus of a capability that needs a fresh document", () => {
  it("reads reload to start once approved mid-session, never active or approved", () => {
    const expected = { tone: "warn", label: "reload to start" };
    const state = optional(["RELOAD_REQUIRED"], true);
    expect(capabilityStatus(state, "reload-required")).toEqual(expected);
    // The reason alone decides it, whatever lifecycle a caller passes.
    expect(capabilityStatus(state, undefined)).toEqual(expected);
  });

  it("an always-on one reads reload to start too, not always on", () => {
    const state: CapabilityState = {
      ...core(true),
      reasons: ["CORE", "RELOAD_REQUIRED"],
    };
    expect(capabilityStatus(state, undefined)).toEqual({
      tone: "warn",
      label: "reload to start",
    });
  });

  it("started in this document, it reads active", () => {
    expect(capabilityStatus(optional([], true), "active")).toEqual({
      tone: "ok",
      label: "active",
    });
  });
});

describe("capabilityStatus of a capability saved for offline use", () => {
  it("reads saved offline while approved and not running here", () => {
    expect(capabilityStatus(optional([], true), "cached-offline")).toEqual({
      tone: "ok",
      label: "saved offline",
    });
  });

  it("never claims saved offline for what the plan does not approve", () => {
    expect(
      capabilityStatus(optional(["NOT_SELECTED"], false), "cached-offline")
        .label,
    ).not.toBe("saved offline");
  });
});
