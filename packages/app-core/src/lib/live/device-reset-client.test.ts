import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { deferred } from "../__tests__/deferred.js";
import { DeviceClient, DeviceError, type DevicePipe } from "./device-client.js";
import {
  type DeviceMessage,
  type DeviceRequest,
  readDeviceMessage,
} from "./device-messages.js";
import {
  type ResetAction,
  type ResetRequestDetails,
  readDeviceResetMessage,
  resetRequestDigest,
} from "./device-reset-messages.js";

import { FAKE_CLOCK } from "./live-clock.fixture.js";

function pipe() {
  const sent = deferred<DeviceRequest>();
  let hear: (message: DeviceMessage) => void = () => undefined;
  const made: DevicePipe = {
    send: vi.fn((request: DeviceRequest) => {
      sent.resolve(request);
      return true;
    }),
    onMessage: (handler) => {
      hear = handler;
    },
    onEnd: () => undefined,
  };
  return { made, sent, reply: (message: DeviceMessage) => hear(message) };
}

const details: ResetRequestDetails & { actions: ResetAction[] } = {
  origin: "https://accounts.example.test",
  item: "metadata",
  runtime: "agent-browser",
  model: "decision-model",
  expiresAt: 1_800_000_060_000,
  actions: ["password_reset.domain_metadata.list"],
};

describe("password reset wire", () => {
  it("requires one exact action per request and binds metadata to its sentinel", async () => {
    const digest = await resetRequestDigest(details);
    expect(
      readDeviceMessage("dev.reset", { req: "r1", ...details, digest }),
    ).toMatchObject({ t: "dev.reset", actions: details.actions });
    expect(
      readDeviceMessage("dev.reset", {
        req: "r2",
        ...details,
        actions: [...details.actions, "password_reset.item.use"],
        digest,
      }),
    ).toBeNull();
    expect(
      readDeviceMessage("dev.reset", {
        req: "r3",
        ...details,
        item: "item-1",
        digest,
      }),
    ).toBeNull();
    expect(
      readDeviceMessage("dev.reset", {
        req: "r4",
        ...details,
        digest,
        apiKey: "canary",
      }),
    ).toBeNull();
  });

  it("admits bounded metadata replies but rejects secret or unknown fields", () => {
    const grant = {
      req: "r1",
      grant: "reset-r1",
      ...details,
      digest: `sha256:${"a".repeat(64)}`,
      items: [{ id: "item-1", name: "Account", origins: [details.origin] }],
    };
    const item = grant.items[0];
    if (!item) throw new Error("Metadata fixture requires an item");
    expect(readDeviceResetMessage("dev.reset.grant", grant)).toMatchObject({
      t: "dev.reset.grant",
      items: grant.items,
    });
    expect(
      readDeviceResetMessage("dev.reset.grant", {
        ...grant,
        items: [{ ...item, username: "person@example.test" }],
      }),
    ).toBeNull();
    expect(
      readDeviceResetMessage("dev.reset.grant", { ...grant, pepper: "canary" }),
    ).toBeNull();
    expect(
      readDeviceResetMessage("dev.reset.grant", {
        ...grant,
        item: "item-1",
        actions: ["password_reset.item.use"],
      }),
    ).toBeNull();
  });
});

describe("device reset client", () => {
  beforeEach(() => vi.useFakeTimers({ ...FAKE_CLOCK, now: 1_800_000_000_000 }));
  afterEach(() => vi.useRealTimers());

  async function exchange(grant: string) {
    const owner = pipe();
    const client = new DeviceClient(owner.made);
    onTestFinished(() => client.close());
    const pending = client.reset("stable-request", {
      ...details,
      item: "item-1",
      expiresAt: Date.now() + 60_000,
      actions: ["password_reset.item.use"],
    });
    const request = await Promise.race([owner.sent.promise, pending]);
    expect(owner.made.send).toHaveBeenCalledOnce();
    if (request.t !== "dev.reset") throw new Error("Expected a reset request");
    expect(request).toMatchObject({
      item: "item-1",
      actions: ["password_reset.item.use"],
    });
    owner.reply({ ...request, t: "dev.reset.grant", grant });
    return { request, pending };
  }

  it("keeps the caller's stable request id and validates the returned grant", async () => {
    const grant = "reset-stable-request";
    const { request, pending } = await exchange(grant);
    expect(request.req).toBe("stable-request");
    await expect(pending).resolves.toMatchObject({ grant });
  });

  it("refuses a grant from another request or action", async () => {
    const { pending } = await exchange("forged-grant");
    await expect(pending).rejects.toBeInstanceOf(DeviceError);
  });
});
