import { describe, expect, it } from "vitest";

import {
  type BootstrapDependencyNode,
  assertBootstrapFeasible,
  findBootstrapCycles,
  hasIndependentBootstrapPath,
} from "./bootstrap-graph.js";
import { ProtectionError } from "./errors.js";

function node(
  kind: BootstrapDependencyNode["kind"],
  name: string,
  availability: BootstrapDependencyNode["availability"],
  ...dependsOn: string[]
): BootstrapDependencyNode {
  return { id: kind + ":" + name, kind, availability, dependsOn };
}

describe("bootstrap-graph (KP-26 / KP-37)", () => {
  it("accepts a password protector with no vault-sealed dependency", () => {
    const nodes = [node("protector", "password", "independent")];
    expect(findBootstrapCycles(nodes)).toEqual([]);
    expect(hasIndependentBootstrapPath(nodes, ["protector:password"])).toBe(
      true,
    );
    expect(() =>
      assertBootstrapFeasible(nodes, ["protector:password"]),
    ).not.toThrow();
  });

  it("detects age identity sealed only inside the locked vault (KP-26)", () => {
    const nodes = [
      node("protector", "age", "vault-sealed", "age-identity:primary"),
      node("age-identity", "primary", "vault-sealed", "protector:age"),
    ];
    const cycles = findBootstrapCycles(nodes);
    expect(cycles.length).toBeGreaterThan(0);
    expect(hasIndependentBootstrapPath(nodes, ["protector:age"])).toBe(false);
    expect(() => assertBootstrapFeasible(nodes, ["protector:age"])).toThrow(
      ProtectionError,
    );
    try {
      assertBootstrapFeasible(nodes, ["protector:age"]);
    } catch (error) {
      expect(error).toBeInstanceOf(ProtectionError);
      if (error instanceof ProtectionError) {
        expect(error.code).toBe("bootstrap_cycle");
      }
    }
  });

  it("rejects cloud protector whose only credential is vault-sealed (KP-37)", () => {
    const nodes = [
      node("protector", "aws-kms", "vault-sealed", "cloud-credential:aws"),
      node("cloud-credential", "aws", "vault-sealed"),
    ];
    expect(hasIndependentBootstrapPath(nodes, ["protector:aws-kms"])).toBe(
      false,
    );
    expect(() => assertBootstrapFeasible(nodes, ["protector:aws-kms"])).toThrow(
      /locked vault/,
    );
  });

  it("allows cloud protector when an independent native session can recover", () => {
    const nodes = [
      node("protector", "aws-kms", "independent", "native-session:aws"),
      node("native-session", "aws", "independent"),
      node("cloud-credential", "in-vault", "vault-sealed"),
    ];
    expect(hasIndependentBootstrapPath(nodes, ["protector:aws-kms"])).toBe(
      true,
    );
    expect(() =>
      assertBootstrapFeasible(nodes, ["protector:aws-kms"]),
    ).not.toThrow();
  });

  it("does not treat external-unproven alone as an independent path", () => {
    const nodes = [node("protector", "age-recovery", "external-unproven")];
    expect(hasIndependentBootstrapPath(nodes, ["protector:age-recovery"])).toBe(
      false,
    );
  });

  it("ignores cycles that never enter vault-sealed material", () => {
    const nodes = [
      node("protector", "password", "independent"),
      node("hardware", "a", "independent", "hardware:b"),
      node("hardware", "b", "independent", "hardware:a"),
    ];
    expect(findBootstrapCycles(nodes)).toEqual([]);
    expect(() =>
      assertBootstrapFeasible(nodes, ["protector:password"]),
    ).not.toThrow();
  });

  it("still reports a cycle mixing in a vault-sealed node only when fully sealed", () => {
    const nodes = [
      node("protector", "password", "independent"),
      node("vault-secret", "a", "vault-sealed", "vault-secret:b"),
      node("vault-secret", "b", "vault-sealed", "vault-secret:a"),
    ];
    const cycles = findBootstrapCycles(nodes);
    expect(cycles.length).toBeGreaterThan(0);
    expect(() =>
      assertBootstrapFeasible(nodes, ["protector:password"]),
    ).toThrow(/vault-sealed/);
  });
});
