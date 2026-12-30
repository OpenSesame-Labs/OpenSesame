import { MemoryRepositories } from "@opensesame/database";
import { createTestChannelAdapter } from "@opensesame/identity-worker/testkit";
import type { NotificationDelivery, OutboxEvent } from "@opensesame/os-domain";
import { withTestResources } from "@opensesame/testing";
import { describe, expect, it } from "vitest";
import {
  createRoutePlanStore,
  deliverNotifications,
  registryFromAdapters,
  routeNotification,
} from "../notifications.js";
import { nextAttemptDelayMs } from "../webhooks.js";

const sent = (providerMessageRef: string) =>
  ({ ok: true, providerMessageRef }) as const;
const slack = (options?: Parameters<typeof createTestChannelAdapter>[1]) =>
  createTestChannelAdapter("slack", options);

const eventType = "authority.invocation.requested";
const notification = {
  eventType,
  notificationClass: "authorization_request",
} as const;

const deliveryTime = new Date("2026-11-17T00:00:00Z");
const delivery: NotificationDelivery = {
  id: "delivery-1",
  principalId: "person-1",
  kind: "slack",
  ...notification,
  outboxEventId: "outbox-1",
  payload: {},
  confidentiality: "minimal",
  state: "pending",
  attempts: 0,
  nextAttemptAt: deliveryTime,
  createdAt: deliveryTime,
};

describe("test channel adapter", () => {
  const deliveryInput = () => ({ delivery, now: deliveryTime });
  it("keeps minimal renderings free of the input payload", () => {
    const channel = slack();
    const input = {
      ...notification,
      confidentiality: "minimal" as const,
      payload: { secret: "must-not-be-rendered" },
    };
    expect(channel.render(input)).toEqual({
      eventType,
      confidentiality: "minimal",
    });
    input.payload.secret = "changed";
    expect(channel.rendered[0]?.payload.secret).toBe("must-not-be-rendered");
  });

  it.each(["descriptive", "full"] as const)(
    "does not copy arbitrary payload fields into a %s rendering",
    (confidentiality) => {
      const channel = slack();
      const result = channel.render({
        ...notification,
        confidentiality,
        payload: {
          eventType: "fake-event",
          confidentiality: "fake-level",
          requesterLabel: "private-requester",
          authorizationDetails: [{ account: "private-account" }],
          access_token: "private-token",
        },
      });
      expect(result).toEqual({ eventType, confidentiality });
      expect(JSON.stringify(result)).not.toContain("private-");
    },
  );

  it("scripts failures and successes, refuses exhaustion, and rewinds on reset", async () => {
    const channel = slack({
      deliveryScript: [new Error("offline"), sent("sent")],
    });
    const input = deliveryInput();
    await expect(channel.deliver(input)).rejects.toThrow("offline");
    await expect(channel.deliver(input)).resolves.toEqual({
      ok: true,
      providerMessageRef: "sent",
    });
    await expect(channel.deliver(input)).rejects.toThrow(/script exhausted/);
    expect(channel.sent).toHaveLength(3);
    channel.reset();
    expect(channel.sent).toHaveLength(0);
    await expect(channel.deliver(input)).rejects.toThrow("offline");
  });

  it("isolates instances and closes without leaving test data behind", async () => {
    const first = slack();
    const second = slack();
    await withTestResources(async (scope) => {
      scope.use(first);
      await first.deliver(deliveryInput());
      expect(second.sent).toHaveLength(0);
    });
    await first.close();
    expect(first.sent).toHaveLength(0);
    await expect(first.deliver(deliveryInput())).rejects.toThrow(/closed/);
    expect(() => first.reset()).toThrow(/closed/);
    await expect(second.deliver(deliveryInput())).resolves.toMatchObject({
      ok: true,
    });
  });

  it("does not report a successful send when unconfigured", async () => {
    const channel = slack({ configured: false });
    expect(channel.isConfigured()).toBe(false);
    await expect(channel.deliver(deliveryInput())).resolves.toEqual({
      ok: false,
      retryable: false,
      error: "unconfigured",
    });
  });
});

it("chaos: a routed notification is retried after a temporary failure and succeeds", async () => {
  await withTestResources(async (scope) => {
    const now = new Date("2026-08-24T12:00:00.000Z");
    let clock = now;
    const channel = scope.use(
      slack({
        deliveryScript: [
          { ok: false, retryable: true, error: "status 503" },
          sent("ref_after_retry"),
        ],
      }),
    );
    const repos = new MemoryRepositories();
    await repos.channelBindings.create({
      id: "chb_slack",
      principalId: "prn_approver",
      kind: "slack",
      providerId: "slack",
      providerTenantId: "tenant_slack",
      providerSubjectId: "subject_slack",
      state: "active",
      verification: "provider_oauth_install",
      createdAt: now,
      metadata: {},
      version: 1,
    });
    await repos.notificationPreferences.upsert({
      principalId: "prn_approver",
      byClass: {
        authorization_request: { channels: ["slack"], fanOut: false },
      },
      updatedAt: now,
      version: 1,
    });
    const event: OutboxEvent = {
      id: "obx_1",
      aggregateType: notification.notificationClass,
      aggregateId: "areq_1",
      eventType,
      payload: {
        principalId: "prn_approver",
        authReqId: "areq_1",
        requestDigest: "sha256:abc",
      },
      createdAt: now,
      availableAt: now,
      attempts: 0,
    };
    const deps = {
      repos,
      clock: () => clock,
      adapters: registryFromAdapters([channel]),
      plans: createRoutePlanStore(),
    };

    expect(await routeNotification(deps, event)).toMatchObject({ enqueued: 1 });
    expect(await deliverNotifications(deps)).toMatchObject({ failed: 1 });
    expect(await deliverNotifications(deps)).toMatchObject({ delivered: 0 });
    expect(channel.sent).toHaveLength(1);
    clock = new Date(now.getTime() + nextAttemptDelayMs(1) + 1);
    expect(await deliverNotifications(deps)).toMatchObject({ delivered: 1 });
    expect(
      (await repos.notificationDeliveries.listForRequest("areq_1"))[0],
    ).toMatchObject({
      state: "delivered",
      attempts: 2,
      providerMessageRef: "ref_after_retry",
    });
    expect(channel.sent).toHaveLength(2);
  });
});
