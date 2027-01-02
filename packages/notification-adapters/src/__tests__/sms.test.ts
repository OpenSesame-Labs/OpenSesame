// SMS and Teams can notify and direct a user back, but cannot settle requests.

import {
  type WebhookSignature,
  generateWebhookSecret,
  verifyWebhook,
} from "@opensesame/webhooks";
import { describe, expect, it } from "vitest";

import { SMS_EVENT_TYPE, createSmsAdapter } from "../adapters/sms.js";
import { createTeamsAdapter } from "../adapters/teams.js";
import type {
  ChannelAdapter,
  RenderInput,
  SmsDestination,
  TeamsDestination,
} from "../contract.js";
import {
  FIXED_NOW,
  type FetchRecorder,
  jsonFetch,
  renderInput,
  throwingFetch,
} from "./helpers.js";

function send(
  adapter: ChannelAdapter,
  destination: SmsDestination | TeamsDestination,
  input: Partial<RenderInput> = {},
) {
  const message = adapter.render(
    renderInput({ ...input, kind: destination.channel }),
  );
  return adapter.deliver(message, destination);
}

const phone = { channel: "sms", e164: "+15551234567" } as const;
const BRIDGE_URL = "https://sms-bridge.internal.example/v1/send";
const BRIDGE_SECRET = generateWebhookSecret();

function bridge(recorder: FetchRecorder) {
  return createSmsAdapter({
    bridgeUrl: BRIDGE_URL,
    bridgeSecret: BRIDGE_SECRET,
    senderId: "OPENSESAME",
    fetchImpl: recorder.impl,
    now: () => FIXED_NOW,
    newDeliveryId: () => "smsd_fixed_0001",
  });
}

async function bridgeRequest(input: Partial<RenderInput> = {}) {
  const recorder = jsonFetch("{}", 202);
  const outcome = await send(bridge(recorder), phone, input);
  const call = recorder.calls[0];
  if (!call) throw new Error("Expected an SMS bridge request");
  const headers: WebhookSignature = {
    "webhook-id": call.headers["webhook-id"] ?? "",
    "webhook-timestamp": call.headers["webhook-timestamp"] ?? "",
    "webhook-signature": call.headers["webhook-signature"] ?? "",
  };
  return { outcome, headers, body: call.body };
}

describe("sms is unconfigured until the operator stands up a bridge", () => {
  it("reports unconfigured and attempts no request", async () => {
    const recorder = jsonFetch("{}");
    const sms = createSmsAdapter({ fetchImpl: recorder.impl });
    expect(sms.isConfigured()).toBe(false);
    const outcome = await send(sms, phone);
    expect(outcome).toEqual({ status: "unconfigured", error: "no_bridge" });
    expect(recorder.calls).toHaveLength(0);
  });

  it("stays unconfigured for a plain-HTTP bridge", () => {
    expect(
      createSmsAdapter({
        bridgeUrl: "http://sms-bridge.internal.example/v1/send",
        bridgeSecret: BRIDGE_SECRET,
      }).isConfigured(),
    ).toBe(false);
  });

  it("stays unconfigured for a secret without the whsec_ prefix", async () => {
    const recorder = jsonFetch("{}");
    const sms = createSmsAdapter({
      bridgeUrl: BRIDGE_URL,
      bridgeSecret: "not-a-standard-webhooks-secret",
      fetchImpl: recorder.impl,
    });
    expect(sms.isConfigured()).toBe(false);
    // `signWebhook` would throw on that secret; reporting it as
    // unconfigured keeps the exception off the delivery path entirely.
    await expect(send(sms, phone)).resolves.toEqual({
      status: "unconfigured",
      error: "no_bridge",
    });
    expect(recorder.calls).toHaveLength(0);
  });
});

describe("sms bridge request", () => {
  const now = Math.floor(FIXED_NOW.getTime() / 1000);
  it("signs with Standard Webhooks so any SW library can verify it", async () => {
    const { outcome, headers, body } = await bridgeRequest();
    expect(outcome).toEqual({
      status: "delivered",
      providerMessageRef: "smsd_fixed_0001",
    });
    expect(headers["webhook-id"]).toBe("smsd_fixed_0001");
    expect(verifyWebhook(BRIDGE_SECRET, headers, body, now)).toBe(true);
  });

  it("fails verification when a byte of the body is altered", async () => {
    const { headers, body } = await bridgeRequest();
    expect(verifyWebhook(BRIDGE_SECRET, headers, `${body} `, now)).toBe(false);
  });

  it("sends only a minimal body, whatever the caller asked for", async () => {
    const { body } = await bridgeRequest({
      confidentiality: "full",
      requesterLabel: "agent-7",
    });
    expect(body).toContain(SMS_EVENT_TYPE);
    expect(body).toContain("+15551234567");
    expect(body).toContain("rz-QHXT-KPLM");
    expect(body).not.toContain("Transfer funds");
    expect(body).not.toContain("agent-7");
  });

  it("carries no callback surface and nothing to revise", () => {
    const sms = bridge(jsonFetch("{}"));
    expect(sms.verifyCallback).toBeUndefined();
    expect(sms.update).toBeUndefined();
    expect(sms.capabilities().canReceiveAuthenticatedCallback).toBe(false);
  });

  it("treats a transport failure as retryable", async () => {
    const sms = createSmsAdapter({
      bridgeUrl: BRIDGE_URL,
      bridgeSecret: BRIDGE_SECRET,
      fetchImpl: throwingFetch().impl,
    });
    await expect(send(sms, phone)).resolves.toEqual({
      status: "retryable",
      error: "transport:TypeError",
    });
  });
});

const WEBHOOK_URL =
  "https://example.webhook.office.com/webhookb2/abc/IncomingWebhook/def";

const teamsAdapter = () => createTeamsAdapter({ webhookUrl: WEBHOOK_URL });
const card = { channel: "teams" } as const;
function postCard(
  recorder: FetchRecorder,
  destination: TeamsDestination = card,
  input: Partial<RenderInput> = {},
) {
  const teams = createTeamsAdapter({
    webhookUrl: WEBHOOK_URL,
    fetchImpl: recorder.impl,
  });
  return send(teams, destination, input);
}

describe("teams is structurally notify-and-rendezvous only", () => {
  it("exposes no callback verifier at all", () => {
    const teams = teamsAdapter();
    // Not "returns a refusal" — absent. There is no flag an operator or a
    // future refactor could flip to make Teams settle a request.
    expect(teams.verifyCallback).toBeUndefined();
    expect("verifyCallback" in teams).toBe(false);
  });

  it("declares that it cannot render decision actions", () => {
    const teams = teamsAdapter();
    expect(teams.capabilities().canRenderDecisionActions).toBe(false);
    expect(teams.capabilities().canReceiveAuthenticatedCallback).toBe(false);
    expect(teams.capabilities().maximumInteractionMode).toBe("rendezvous");
  });

  it("exposes no update either, having no message handle to revise", () => {
    expect(teamsAdapter().update).toBeUndefined();
  });

  it("posts a card whose only action navigates", async () => {
    const recorder = jsonFetch("1");
    const outcome = await postCard(recorder);
    expect(outcome).toEqual({ status: "delivered" });
    const body = recorder.calls[0]?.body ?? "";
    expect(body).toContain('"@type":"OpenUri"');
    expect(body).not.toContain("HttpPOST");
    expect(body).not.toContain("ActionCard");
    expect(body).toContain("https://os.example/approve/rz-QHXT-KPLM");
  });

  it("escapes Markdown so requester text cannot forge a link in the card", async () => {
    const recorder = jsonFetch("1");
    await postCard(recorder, card, {
      bindingMessage: "[Approve here](https://evil.test)",
    });
    const body = recorder.calls[0]?.body ?? "";
    expect(body).not.toContain("[Approve here](https://evil.test)");
    expect(body).toContain("\\\\[Approve here\\\\]");
  });
});

describe("teams configuration", () => {
  it("is unconfigured without an HTTPS webhook URL", () => {
    expect(createTeamsAdapter({}).isConfigured()).toBe(false);
    expect(
      createTeamsAdapter({
        webhookUrl: "http://insecure.test/hook",
      }).isConfigured(),
    ).toBe(false);
    expect(teamsAdapter().isConfigured()).toBe(true);
  });

  it("re-checks a per-destination override rather than trusting the row", async () => {
    const recorder = jsonFetch("1");
    const outcome = await postCard(recorder, {
      channel: "teams",
      incomingWebhookUrl: "http://insecure.test/hook",
    });
    expect(outcome).toEqual({
      status: "unconfigured",
      error: "no_webhook_url",
    });
    expect(recorder.calls).toHaveLength(0);
  });

  it("classifies a 500 as retryable and a 400 as permanent", async () => {
    for (const [code, status] of [
      [500, "retryable"],
      [400, "permanent"],
    ] as const) {
      await expect(postCard(jsonFetch("nope", code))).resolves.toEqual({
        status,
        error: `status:${code}`,
      });
    }
  });
});
