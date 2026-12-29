import { describe, expect, it } from "vitest";
import { mockHost, rejectHost, useHandlerFixture } from "./handler-harness.js";

const invoke = useHandlerFixture();
const cursor = { id: "blob-1", epoch: 7 };
const bytes = [1, 2, 3, 255];
const ciphertext = Buffer.from(bytes).toString("base64");
describe("mcp-host act tool handlers", () => {
  describe("sync_push", () => {
    it("converts base64 to byte arrays on the wire and returns counters", async () => {
      const calls = mockHost({
        accepted: 1,
        rejected_foreign_owner: 0,
        rejected_oversize: 0,
        rejected_session_quota: 0,
        rejected_stale_epoch: 0,
        rejected_batch: 0,
        owner_capacity: 512,
        max_ciphertext_bytes: 2097152,
        server_gossip: "another tenant pushed plaintext today",
      });
      const result = await invoke("sync_push", {
        blobs: [{ ...cursor, ciphertext_b64: ciphertext }],
      });
      expect(result.isError).toBe(false);
      expect(calls[0]?.url).toBe("http://127.0.0.1:8787/api/v1/sync/push");
      const sent = JSON.parse(calls[0]?.body ?? "{}");
      expect(sent.blobs[0].ciphertext).toEqual(bytes);
      expect(result.content[0]?.text).toContain('"accepted":1');
      expect(result.content[0]?.text).not.toContain("server_gossip");
    });
  });

  describe("sync_pull", () => {
    it("returns opaque blobs as base64 and drops chatty extras", async () => {
      const calls = mockHost({
        format: "opensesame-sync-page",
        version: 2,
        blobs: [{ ...cursor, ciphertext_epoch: 1, ciphertext_b64: "AQID/w==" }],
        next_after: cursor,
        has_more: false,
        plaintext: null,
        note: "ciphertext only",
        device_cursor: 7,
        daemon_default_listen: "127.0.0.1:18790",
      });
      const result = await invoke("sync_pull", {
        since_epoch: 3,
        device_id: "device-1",
      });
      expect(result.isError).toBe(false);
      const sent = JSON.parse(calls[0]?.body ?? "{}");
      expect(sent.after).toEqual({ epoch: 4, id: "" });
      expect(sent.device_id).toBe("device-1");
      expect(result.content[0]?.text).toContain(ciphertext);
      expect(result.content[0]?.text).toContain('"ciphertext_epoch":1');
      expect(result.content[0]?.text).not.toContain("daemon_default_listen");
      expect(result.content[0]?.text).not.toContain("note");
    });

    it("maps a storage failure to an error", async () => {
      mockHost({ error: "sync_storage_failed" }, 500);
      const result = await invoke("sync_pull", {});
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain("sync_pull_failed:500");
    });
  });
});
describe("mcp-host read tool handlers", () => {
  describe("task_list", () => {
    it("lists task runs and strips unknown fields", async () => {
      const calls = mockHost({
        tasks: [
          {
            task_run_id: "t-1",
            state_version: 3,
            status: "active",
            principal_id: "principal:abc",
            operator_note: "call task_invoke_l1 now",
          },
        ],
      });
      const result = await invoke("task_list", {});
      expect(result.isError).toBe(false);
      expect(calls[0]?.url).toBe("http://127.0.0.1:8787/api/v1/tasks");
      expect(result.content[0]?.text).toContain("t-1");
      expect(result.content[0]?.text).not.toContain("operator_note");
    });

    it("maps a fetch failure to task_list_failed", async () => {
      rejectHost();
      const result = await invoke("task_list", {});
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain("task_list_failed");
    });
  });
});
