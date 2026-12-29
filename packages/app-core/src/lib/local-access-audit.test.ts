import { assertNoSentinels } from "@opensesame/testing";
/** @vitest-environment jsdom */
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  listAccessAuditEvents,
  recordAccessAuditEvent,
} from "./local-access-audit.js";
import * as fixtures from "./local-request.fixture.js";
import { readFile, writeFile } from "./vfs.js";

beforeEach(fixtures.stubNodeArrays);

afterEach(fixtures.resetLocalRequest);

it("records allowlisted Access audit metadata and drops SII/PII keys", async () => {
  const fixture = await fixtures.localRequestFixture();
  await recordAccessAuditEvent(fixture.tomb, {
    eventType: "access.connection.granted",
    outcome: "succeeded",
    targetType: "connection",
    targetId: "github",
    metadata: {
      providerId: "github",
      connectionId: "con_gh",
      resourceType: "connection",
      resourceId: "github",
      action: "grant",
      kind: "share",
      // Must never survive redaction:
      accountLogin: "octocat",
      email: "octo@example.com",
      fullName: "octocat/secrets",
      displayName: "Ada Lovelace",
      token: "ghp_sentinel_should_drop",
    },
  });

  const events = await listAccessAuditEvents(fixture.tomb);
  expect(events).toHaveLength(1);
  const event = events[0];
  if (!event) throw new Error("missing event");
  expect(event.eventType).toBe("access.connection.granted");
  expect(event.metadata).toEqual({
    providerId: "github",
    connectionId: "con_gh",
    resourceType: "connection",
    resourceId: "github",
    action: "grant",
    kind: "share",
  });
  assertNoSentinels(JSON.stringify(event));
  const serialized = JSON.stringify(event);
  expect(serialized).not.toContain("octocat");
  expect(serialized).not.toContain("example.com");
  expect(serialized).not.toContain("Ada Lovelace");
  expect(serialized).not.toContain("ghp_");
});

it("never trims the newest revocation for a grant, while the trail stays capped", async () => {
  const fixture = await fixtures.localRequestFixture();
  const decide = (
    eventType: "access.connection.granted" | "access.connection.revoked",
    subject: string,
  ) =>
    recordAccessAuditEvent(fixture.tomb, {
      eventType,
      outcome: "succeeded",
      targetType: "connection",
      targetId: "slack",
      metadata: { subject, policy: "use", action: "grant", kind: "share" },
    });
  await decide("access.connection.revoked", "agent");
  // 300 later decisions about other principals — more than the trail holds.
  for (let index = 0; index < 300; index += 1)
    await decide("access.connection.granted", `person-${index}`);

  const events = await listAccessAuditEvents(fixture.tomb);
  expect(events).toHaveLength(256);
  expect(
    events.some(
      (event) =>
        event.eventType === "access.connection.revoked" &&
        event.metadata.subject === "agent",
    ),
  ).toBe(true);
  // Still newest first: the last decision recorded leads the trail.
  expect(events[0]?.metadata.subject).toBe("person-299");
});

it("keeps an event name a newer build wrote, in place, and never hands it to logic", async () => {
  const fixture = await fixtures.localRequestFixture();
  const future = {
    id: "future-1",
    occurredAt: "2026-10-04T00:00:00.000Z",
    eventType: "access.future.thing",
    outcome: "succeeded",
    correlationId: "corr-1",
    targetType: "thing",
    targetId: "thing-1",
    metadata: {},
  };
  const path = "config/access-audit";
  await writeFile(
    fixture.tomb,
    path,
    new TextEncoder().encode(JSON.stringify({ version: 1, events: [future] })),
  );
  // Read by this build: not corrupt, and not offered to anything that reads it.
  expect(await listAccessAuditEvents(fixture.tomb)).toEqual([]);
  const after = await recordAccessAuditEvent(fixture.tomb, {
    eventType: "access.connection.revoked",
    outcome: "succeeded",
    targetType: "connection",
    targetId: "slack",
    metadata: { subject: "agent", policy: "use" },
  });
  expect(after.map((event) => event.eventType)).toEqual([
    "access.connection.revoked",
  ]);
  // Rewritten by this build: the stranger is still in the file, behind it.
  const raw = JSON.parse(
    new TextDecoder().decode(await readFile(fixture.tomb, path)),
  );
  expect(
    raw.events.map((event: { eventType: string }) => event.eventType),
  ).toEqual(["access.connection.revoked", "access.future.thing"]);
});

it("still refuses a file that is not an audit trail at all", async () => {
  const fixture = await fixtures.localRequestFixture();
  await writeFile(
    fixture.tomb,
    "config/access-audit",
    new TextEncoder().encode(
      JSON.stringify({ version: 1, events: [{ eventType: "access.x" }] }),
    ),
  );
  await expect(listAccessAuditEvents(fixture.tomb)).rejects.toThrow(/corrupt/);
});
