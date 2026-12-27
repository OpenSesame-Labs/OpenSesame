/** @vitest-environment jsdom */
import {
  registerContributionForTest,
  resetContributionsForTest,
} from "@opensesame/app-core/lib/contributions.js";
import { createTypedItem, itemTypeRegistry } from "@opensesame/vault-core";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  EnvironmentFields,
  EnvironmentFieldsRead,
  environmentProblem,
} from "../../sections/vault/EnvironmentFields.js";
import { editorDraftError } from "../../sections/vault/item-editor-persist.js";
import { TypedFieldInputs } from "../../sections/vault/TypedFields.js";
import {
  NO_SIDE_EFFECTS,
  expectLifecycle,
  importUnderSpies,
  runtimeOf,
} from "../runtime-test-kit.js";
import { createTestContext } from "../test-context.js";
import type * as Runtime from "./runtime.js";

let runtime: typeof Runtime;

const KIND = {
  kind: "environment",
  label: "Environments",
  segment: "environments",
  order: 80,
  typed: {
    Fields: EnvironmentFields,
    View: EnvironmentFieldsRead,
    problem: environmentProblem,
  },
};

const VALUES = { environment: "staging", schema: "API_KEY=", aliases: "" };

function environmentType() {
  const definition = itemTypeRegistry().get("environment");
  if (!definition) throw new Error("environment is not a built-in type");
  return definition;
}

function drawFields() {
  render(
    <TypedFieldInputs
      definition={environmentType()}
      typeId="environment"
      itemName="api"
      values={VALUES}
      onChange={() => {}}
    />,
  );
}

afterEach(() => {
  cleanup();
  resetContributionsForTest();
});

describe("vault.environments runtime", () => {
  it("imports with no fetch, timer, DOM or storage side effect", async () => {
    const loaded = await importUnderSpies(() => import("./runtime.js"));
    runtime = loaded.module;
    expect(loaded.effects).toEqual(NO_SIDE_EFFECTS);
  });

  it("adds the Environment item kind and no vault key, route, notice job or settings panel", async () => {
    await expectLifecycle(runtimeOf(runtime), {
      capability: "vault.environments",
      kinds: ["item-kind"],
      count: 1,
    });
  });

  it("registers the kind the type picker and vault rail read", async () => {
    const t = createTestContext();
    const handle = await runtime.capabilityRuntime.activate(t.ctx);
    expect(t.entries("item-kind")).toEqual([
      {
        kind: "environment",
        label: "Environments",
        segment: "environments",
        order: 80,
        typed: {
          Fields: EnvironmentFields,
          View: EnvironmentFieldsRead,
          problem: environmentProblem,
        },
      },
    ]);
    expect(t.entries("vault-command")).toEqual([]);
    expect(t.entries("background-job")).toEqual([]);
    expect(t.entries("route")).toEqual([]);
    expect(t.entries("command-path")).toEqual([]);
    expect(t.entries("settings-panel")).toEqual([]);
    await handle.dispose();
  });
});

describe("an Environment item's own fields", () => {
  it("draws the generated file with the capability on", () => {
    registerContributionForTest("item-kind", KIND);
    drawFields();
    expect(screen.getByText("api.staging.env.schema")).toBeTruthy();
  });

  it("opens a stored item in the generic fields with it off", () => {
    drawFields();
    expect(screen.queryByText("api.staging.env.schema")).toBeNull();
    expect(screen.getByDisplayValue("API_KEY=")).toBeTruthy();
  });

  it("checks the schema before a save, only with the capability on", () => {
    const draft = createTypedItem(
      environmentType(),
      { ...VALUES, schema: "not a key" },
      "api",
    );
    expect(editorDraftError(draft)).toBeNull();
    registerContributionForTest("item-kind", KIND);
    expect(editorDraftError(draft)).toBe(
      "Line 1 is not a key, comment, or blank line.",
    );
  });
});
