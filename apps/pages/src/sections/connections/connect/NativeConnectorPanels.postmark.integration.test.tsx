/** @vitest-environment jsdom */
import { once } from "node:events";
import { readDeviceRows } from "@opensesame/app-core/lib/device-connector-records.js";
import {
  configureNativeApiConnector,
  testNativeApiCredential,
} from "@opensesame/app-core/lib/native-api-connectors.js";
import { readNativeConnector } from "@opensesame/app-core/lib/native-connector-store.js";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { expect, it, vi } from "vitest";
import { NativeConnectorPanels } from "./NativeConnectorPanels.js";
import {
  type Collection,
  oracle,
  saved,
} from "./native-collection.test-support.js";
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
const invalid = [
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
];
const c: Collection = {
  provider: "Postmark",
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

  action: "List outbound messages",
  label: "Showing 2 of 194 messages in outbound stream",
  rows: ["<img src=x onerror=alert(1)> — Sent", "Followup — Queued"],
  empty: {
    reply: { TotalCount: 0, Messages: [] },
    label: "Showing 0 of 0 messages in outbound stream",
  },

  invalid,
};
async function renderCollection(c: Collection) {
  const { draft, provider } = c;
  if (c.preflight) await testNativeApiCredential(draft);
  render(
    <MemoryRouter>
      <NativeConnectorPanels
        provider={integrationProvider(draft.providerId)}
        connection={null}
        onFlash={vi.fn()}
        onChanged={() => {}}
      />
    </MemoryRouter>,
  );
  await c.prepare?.();
  await userEvent.type(
    screen.getByLabelText(`${provider} API key`),
    draft.credentials.api_key,
  );
  await userEvent.click(
    screen.getByRole("button", { name: `Verify and connect ${provider}` }),
  );
  await screen.findByRole("button", { name: c.action });
  expect(screen.queryByText(`Check ${provider} access`)).toBeNull();
}

async function checkReload(c: Collection) {
  const o = await oracle(c);
  const apiKey = c.draft.credentials.api_key;
  await renderCollection(c);
  const list = () =>
    userEvent.click(screen.getByRole("button", { name: c.action }));
  await list();
  const section = await screen.findByRole("region", { name: c.label });
  expect(
    within(section)
      .getAllByRole("listitem")
      .map((item) => item.textContent),
  ).toEqual(c.rows);
  expect(section.querySelector("img, a")).toBeNull();
  expect(section.textContent).not.toContain(apiKey);
  expect([...o.fixture.disk.files.values()].join()).not.toContain(apiKey);
  expect(JSON.stringify(readDeviceRows())).not.toContain(apiKey);
  expect(screen.getByLabelText(`${c.provider} API key`)).toHaveProperty(
    "value",
    "",
  );
  await o.fixture.reload();
  await list();
  const verify = c.verify?.path ?? c.path;
  const expected = [verify, c.path, c.path];
  if (c.preflight) expected.unshift(verify);
  await waitFor(() => expect(o.requests).toHaveLength(expected.length));
  expect(o.requests.map((request) => request.path)).toEqual(expected);
  expect(
    o.requests.every((request) => request.authorized && request.emptyBody),
  ).toBe(true);
  const reloaded = await screen.findByRole("region", { name: c.label });
  await within(reloaded).findByText(c.rows[1], { selector: "li" });
}

function checkResponses(c: Collection) {
  it("returns the actual empty collection without fabricating items", async () => {
    const s = await saved(c);
    s.reply(c.empty.reply);
    expect(await s.read()).toEqual({ label: c.empty.label, items: [] });
    if (c.single) {
      s.reply(c.single.reply);
      expect(await s.read()).toEqual({
        label: c.single.label,
        items: [c.single.item],
      });
    }
  });
  it.each(c.invalid.map((invalid) => ({ invalid })))(
    "refuses malformed results and credential echoes %#",
    async ({ invalid }) => {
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
    const inputs = new Map([
      ["url", "https://other.example"],
      ["limit", "10000"],
      ["api_key", "override"],
      ["page_token", "unbounded"],
    ]);
    if (c.extraInput) inputs.set(...c.extraInput);
    for (const [key, value] of inputs)
      await expect(s.read({ [key]: value })).rejects.toThrow("does not accept");
    await expect(
      s.driver.invoke(s.view.connectionId, `provider.${c.resource}.delete`, {}),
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
      s.reply({ error: c.draft.credentials.api_key }, status);
      await expect(s.read()).rejects.toMatchObject({ code, status });
      expect(readNativeConnector(s.view.connectionId)?.status).toBe(
        status === 401 ? "reauthorize" : "connected",
      );
    },
  );
}

function checkStreams(c: Collection) {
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
}

it("reads the saved collection through the shared form and a cold sealed reload", () =>
  checkReload(c));
checkResponses(c);
checkStreams(c);
