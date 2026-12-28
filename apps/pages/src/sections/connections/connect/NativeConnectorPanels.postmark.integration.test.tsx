/** @vitest-environment jsdom */
import { once } from "node:events";
import { readDeviceRows } from "@opensesame/app-core/lib/device-connector-records.js";
import { configureNativeApiConnector } from "@opensesame/app-core/lib/native-api-connectors.js";
import { readNativeConnector } from "@opensesame/app-core/lib/native-connector-store.js";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { expect, it, vi } from "vitest";
import { NativeConnectorPanels } from "./NativeConnectorPanels.js";
import { oracle, saved } from "./native-collection.test-support.js";
import {
  installConnectorIntegration,
  integrationProvider,
} from "./native-connector-integration.test-support.js";

installConnectorIntegration();
const apiKey = "pm_private:resource~key";
const first = {
  MessageID: "0ac29aee-e1cd-480d-b08d-4f48548ff48d",
  MessageStream: "outbound",
  Subject: "<img src=x onerror=alert(1)>",
  Status: "Sent",
  Metadata: { ignoredSecret: apiKey },
};
const second = {
  MessageID: "e30970cd-3901-4cc4-8b52-9e7dd57ce350",
  MessageStream: "outbound",
  Subject: "Followup",
  Status: "Queued",
};
const body = { TotalCount: 194, Messages: [first, second] };

const draft = {
  providerId: "postmark",
  displayName: "Outbound mail",
  parameters: {},
  credentials: { api_key: apiKey },
};
const c = {
  draft,
  resource: "messages",
  origin: "https://api.postmarkapp.com",
  headers: {
    "x-postmark-server-token": apiKey,
    accept: "application/json",
    authorization: undefined,
  },
  verify: { path: "/server", reply: { ID: 1, Name: "Owned Postmark server" } },
  path: "/messages/outbound?count=20&offset=0&messagestream=outbound",
  body,
  streamStart: '{"TotalCount":1,"Messages":[',
  streamField: "MessageID",
};
function mount(onFlash = vi.fn()) {
  render(
    <MemoryRouter>
      <NativeConnectorPanels
        provider={integrationProvider("postmark")}
        connection={null}
        onFlash={onFlash}
        onChanged={() => {}}
      />
    </MemoryRouter>,
  );
  return onFlash;
}
it("reads actual native outbound records from saved shared form and cold sealed reload", async () => {
  const o = await oracle(c);
  mount();
  await userEvent.type(screen.getByLabelText("Postmark API key"), apiKey);
  await userEvent.click(
    screen.getByRole("button", { name: "Verify and connect Postmark" }),
  );
  await screen.findByRole("button", { name: "List outbound messages" });
  expect(screen.queryByText("Check Postmark access")).toBeNull();
  await userEvent.click(
    screen.getByRole("button", { name: "List outbound messages" }),
  );
  const section = await screen.findByRole("region", {
    name: "Showing 2 of 194 messages in outbound stream",
  });
  expect(
    within(section)
      .getAllByRole("listitem")
      .map((item) => item.textContent),
  ).toEqual(["<img src=x onerror=alert(1)> — Sent", "Followup — Queued"]);
  expect(section.querySelector("img, a")).toBeNull();
  expect(section.textContent).not.toContain(apiKey);
  expect([...o.fixture.disk.files.values()].join()).not.toContain(apiKey);
  expect(JSON.stringify(readDeviceRows())).not.toContain(apiKey);
  expect(screen.getByLabelText("Postmark API key")).toHaveProperty("value", "");
  await o.fixture.reload();
  await userEvent.click(
    screen.getByRole("button", { name: "List outbound messages" }),
  );
  await waitFor(() => expect(o.requests).toHaveLength(3));
  expect(o.requests.map((request) => request.path)).toEqual([
    "/server",
    "/messages/outbound?count=20&offset=0&messagestream=outbound",
    "/messages/outbound?count=20&offset=0&messagestream=outbound",
  ]);
  expect(
    o.requests.every((request) => request.authorized && request.emptyBody),
  ).toBe(true);
  expect(
    (
      await screen.findByRole("region", {
        name: "Showing 2 of 194 messages in outbound stream",
      })
    ).textContent,
  ).toContain("Followup — Queued");
});
it("returns an actual empty collection as zero resources, not fabricated items", async () => {
  const s = await saved(c);
  s.reply({ TotalCount: 0, Messages: [] });
  expect(await s.read()).toEqual({
    label: "Showing 0 of 0 messages in outbound stream",
    items: [],
  });
});
it.each([
  { TotalCount: 1, Messages: [{ ...first, MessageID: 1 }] },
  { TotalCount: 0, Messages: [first] },
  { TotalCount: 2, Messages: [first, first] },
  { TotalCount: 1, Messages: [{ ...first, Subject: "bad\nlabel" }] },
  { TotalCount: 1, Messages: [{ ...first, Subject: "x".repeat(4097) }] },
  { TotalCount: 21, Messages: Array.from({ length: 21 }, () => first) },
  { TotalCount: 1, Messages: [{ ...first, MessageStream: "another" }] },
  { TotalCount: 1, Messages: [{ ...first, Status: "unknown" }] },
  { TotalCount: 1, Messages: [first], ErrorCode: 300, Message: apiKey },
  { TotalCount: 1, Messages: [{ ...first, Subject: apiKey }] },
  {
    TotalCount: 1,
    Messages: [{ ...first, Subject: encodeURIComponent(apiKey) }],
  },
])(
  "refuses malformed, oversized, duplicate or credential-reflecting typed results %#",
  async (invalid) => {
    const s = await saved(c);
    s.reply(invalid);
    await expect(s.read()).rejects.toMatchObject({
      code: "response",
      message: "Provider did not return the expected response",
    });
  },
);
it("refuses arbitrary UI request input and unknown actions before network dispatch", async () => {
  const s = await saved(c);
  const invalidInputs = [
    ["url", "https://other.example"],
    ["limit", "10000"],
    ["api_key", "override"],
    ["page_token", "unbounded"],
  ] as const;
  for (const [key, value] of invalidInputs)
    await expect(
      s.driver.invoke(s.view.connectionId, "provider.messages.read", {
        [key]: value,
      }),
    ).rejects.toThrow("does not accept");
  await expect(
    s.driver.invoke(s.view.connectionId, "provider.messages.delete", {}),
  ).rejects.toThrow("Unsupported provider API operation");
  expect(s.requests).toHaveLength(1);
});
it.each([
  [401, "authorization"],
  [403, "permission"],
  [429, "rate-limit"],
  [500, "response"],
] as const)(
  "preserves actual HTTP %s and redacts upstream errors",
  async (status, code) => {
    const s = await saved(c);
    s.reply({ error: apiKey }, status);
    await expect(s.read()).rejects.toMatchObject({ code, status });
    expect(readNativeConnector(s.view.connectionId)?.status).toBe(
      status === 401 ? "reauthorize" : "connected",
    );
  },
);

it("bounds the streamed TLS body at 256 KiB and closes the original socket", async () => {
  const s = await saved(c);
  const held = s.hold();
  const rejected = expect(s.read()).rejects.toMatchObject({
    code: "response",
  });
  const response = await held;
  const closed = once(response, "close");
  response.write(
    `${c.streamStart}{"${c.streamField}":"${"x".repeat(256 * 1024)}`,
  );
  await rejected;
  await closed;
});
it("drains the held read on owner withdrawal and refuses the retained driver", async () => {
  const s = await saved(c);
  const held = s.hold();
  const rejected = expect(s.read()).rejects.toThrow();
  const response = await held;
  const closed = once(response, "close");
  response.write(c.streamStart);
  s.fixture.activation.dispose();
  await rejected;
  await closed;
  await expect(s.read()).rejects.toThrow();
  expect(s.requests).toHaveLength(2);
});
it("rejects a late result after the saved connection revision changes", async () => {
  const s = await saved(c);
  const held = s.hold();
  const rejected = expect(s.read()).rejects.toThrow("changed");
  const response = await held;
  await configureNativeApiConnector({
    ...c.draft,
    displayName: "Renamed",
    credentials: {},
    connectionId: s.view.connectionId,
    revision: s.view.revision,
  });
  response.end(JSON.stringify(c.body));
  await rejected;
  expect(s.requests).toHaveLength(3);
});
