import { beforeEach, describe, expect, it } from "vitest";
import {
  holdHostRequest,
  mockHost,
  useHandlerFixture,
} from "./handler-harness.js";
import { setFetchForTests } from "./host-api.js";
import { projectInvocationResponse } from "./receipt-outcome.js";
import { getTaskContext, setTaskContext } from "./task-context.js";

describe("projectInvocationResponse", () => {
  it.each(["failed", "denied", "cancelled"] as const)(
    "refuses terminal %s without a receipt id",
    (outcome) => {
      expect(
        projectInvocationResponse(true, {
          outcome,
          receipt_schema_version: 6,
        }),
      ).toEqual({ outcome: "indeterminate" });
    },
  );
});

describe("task_invoke_l1 receipt outcomes", () => {
  const run = useHandlerFixture({ requireErrorFlag: true });
  const invoke = () => run("task_invoke_l1", {});
  const id = "018fbd8a-1e78-7a3c-9c24-1ebd832b8dcb";

  beforeEach(() => {
    setTaskContext({
      taskRunId: "t-1",
      stateVersion: 1,
      frozenIntent: {
        intentId: "i-1",
        intentDigest: "sha256:abc",
        operation: "read",
        resource: "r1",
        audience: "https://api.example.test",
        canonicalArguments: {},
      },
    });
  });

  it("preserves recovery material after uncertain delivery", async () => {
    setFetchForTests(async () => new Response("not json", { status: 502 }));
    const result = await invoke();
    expect(result.isError).toBe(true);
    expect(getTaskContext()?.pendingInvocationRecovery).toMatchObject({
      intentId: "i-1",
      intentDigest: "sha256:abc",
      operation: "read",
      resource: "r1",
    });
    expect(getTaskContext()?.frozenIntent).toBeUndefined();
  });

  it("refuses success without a receipt id", async () => {
    mockHost({ outcome: "succeeded", receipt_schema_version: 6 });
    const result = await invoke();
    expect(result.isError).toBe(true);
  });

  it.each([
    { outcome: "succeeded", status: 200, isError: false },
    { outcome: "failed", status: 200, isError: true },
    { outcome: "denied", status: 200, isError: true },
    { outcome: "cancelled", status: 200, isError: true },
    { outcome: "unknown", status: 200, isError: true },
    { outcome: undefined, status: 200, isError: true },
    { outcome: "succeeded", status: 500, isError: true },
  ])(
    "reports $outcome over HTTP $status",
    async ({ outcome, status, isError }) => {
      mockHost({ id, outcome, receipt_schema_version: 6 }, status);
      const result = await invoke();
      expect(result.isError).toBe(isError);
      expect(getTaskContext()?.frozenIntent).toBeUndefined();
    },
  );

  it("refuses a success claim mixed with a materialization denial", async () => {
    mockHost({ outcome: "succeeded", error: "materialize_denied" });
    const result = await invoke();
    expect(result.isError).toBe(true);
  });

  it.each([3, 5])(
    "withholds legacy schema %i provider data",
    async (version) => {
      mockHost({
        id,
        outcome: "succeeded",
        receipt_schema_version: version,
        safe_result_summary: { result: "1-ssecca-ecar" },
        external_request_digest: "1-ssecca-ecar",
      });
      const result = await invoke();
      expect(result.isError).toBe(true);
      expect(JSON.parse(result.content[0]?.text ?? "{}")).toEqual({
        outcome: "indeterminate",
      });
    },
  );

  it("does not return free-form error details", async () => {
    mockHost({ error: "frozen_invoke_denied", detail: "1-ssecca-ecar" }, 403);
    const result = await invoke();
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0]?.text ?? "{}")).toEqual({
      outcome: "indeterminate",
    });
  });

  it("keeps the private receipt opening out of model-visible output", async () => {
    const opening = `hmac-sha256:v1:${"a".repeat(64)}`;
    const privateIntent = "private-original-intent";
    mockHost({
      id,
      outcome: "succeeded",
      receipt_schema_version: 6,
      intent_opening: {
        opening,
        intent_digest: "private-raw-digest",
        intent: { nonce: privateIntent },
      },
    });
    const result = await invoke();
    expect(result.isError).toBe(false);
    expect(JSON.stringify(result)).not.toContain(opening);
    expect(JSON.stringify(result)).not.toContain(privateIntent);
    expect(JSON.stringify(result)).not.toContain("private-raw-digest");
  });

  it("does not return a malformed response body through a parser error", async () => {
    setFetchForTests(
      async () => new Response("1-ssecca-ecar is not JSON", { status: 200 }),
    );
    const result = await invoke();
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).not.toContain("1-ssecca-ecar");
    expect(result.content[0]?.text).toContain("indeterminate");
    expect(getTaskContext()?.frozenIntent).toBeUndefined();
  });

  it("stores reserved receipt id on the task context after invoke", async () => {
    mockHost({ id, outcome: "succeeded", receipt_schema_version: 6 });
    const result = await invoke();
    expect(result.isError).toBe(false);
    expect(getTaskContext()?.pendingInvocationRecovery?.reservedReceiptId).toBe(
      id,
    );
    expect(result.isError).toBe(false);
  });

  it("refuses a malformed receipt id without claiming success", async () => {
    setFetchForTests(
      async () =>
        new Response(
          JSON.stringify({ id: "1-ssecca-ecar", outcome: "succeeded" }),
          {
            status: 200,
          },
        ),
    );
    const result = await invoke();
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).not.toContain("1-ssecca-ecar");
    expect(result.content[0]?.text).toContain("indeterminate");
    expect(
      getTaskContext()?.pendingInvocationRecovery?.reservedReceiptId,
    ).toBeUndefined();
  });

  it("does not attach a late receipt id to a different task", async () => {
    const sent = holdHostRequest();
    const pending = invoke();
    const release = await sent;
    expect(release).toBeTypeOf("function");
    setTaskContext({ taskRunId: "t-2", stateVersion: 2 });
    release(
      Response.json(
        { id, outcome: "succeeded", receipt_schema_version: 6 },
        { status: 200 },
      ),
    );
    const result = await pending;
    expect(result.isError).toBe(false);
    expect(getTaskContext()).toEqual({ taskRunId: "t-2", stateVersion: 2 });
  });
});
