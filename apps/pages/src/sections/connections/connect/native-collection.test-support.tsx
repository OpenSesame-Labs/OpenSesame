import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readDeviceRows } from "@opensesame/app-core/lib/device-connector-records.js";
import {
  configureNativeApiConnector,
  testNativeApiCredential,
} from "@opensesame/app-core/lib/native-api-connectors.js";
import { nativeConnectorDriver } from "@opensesame/app-core/lib/native-connector-drivers.js";
import { readNativeConnector } from "@opensesame/app-core/lib/native-connector-store.js";
import { tlsFetch } from "@opensesame/app-core/lib/native-s3-backup.test-support.js";
import type { BoundaryValue } from "@opensesame/os-domain";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { NativeConnectorPanels } from "./NativeConnectorPanels.js";
import {
  connectorIntegration,
  integrationProvider,
} from "./native-connector-integration.test-support.js";

type Collection = {
  provider: string;
  draft: {
    providerId: string;
    displayName: string;
    parameters: Record<string, string>;
    credentials: { api_key: string };
  };
  resource: string;
  origin: string;
  headers: Record<string, string | undefined>;
  verify?: { path: string; reply: BoundaryValue };
  path: string;
  body: BoundaryValue;
  streamStart: string;
  streamField: string;
  extraInput?: [string, string];
  prepare?: () => Promise<void>;
  preflight?: boolean;
  action: string;
  label: string;
  rows: [string, string];
  empty: { reply: BoundaryValue; label: string };
  single?: {
    reply: BoundaryValue;
    label: string;
    item: { id: string; label: string };
  };
  invalid: BoundaryValue[];
};

function certificate() {
  const directory = mkdtempSync(join(tmpdir(), "native-collection-"));
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
  execFileSync(
    "openssl",
    [
      ..."req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=localhost".split(
        " ",
      ),
      "-addext",
      "subjectAltName=DNS:localhost,IP:127.0.0.1",
      "-keyout",
      join(directory, "key.pem"),
      "-out",
      join(directory, "cert.pem"),
    ],
    { stdio: "ignore" },
  );
  return {
    key: readFileSync(join(directory, "key.pem")),
    cert: readFileSync(join(directory, "cert.pem")),
  };
}

/** Keep protocol expectations independent of the production provider catalog. */
async function oracle(c: Collection) {
  const tls = certificate();
  const fixture = connectorIntegration();
  const requests: { path: string; authorized: boolean; emptyBody: boolean }[] =
    [];
  const send = (response: ServerResponse) =>
    response.end(JSON.stringify(c.body));
  let write: (response: ServerResponse) => void = send;
  const server = createServer(tls, async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const path = request.url ?? "";
    const authorized =
      request.method === "GET" &&
      request.headers.cookie === undefined &&
      Object.entries(c.headers).every(
        ([key, value]) => request.headers[key] === value,
      ) &&
      (path === c.path || path === c.verify?.path);
    const emptyBody = Buffer.concat(chunks).length === 0;
    requests.push({ path, authorized, emptyBody });
    response.setHeader("content-type", "application/json");
    if (!authorized || !emptyBody) {
      response.writeHead(403);
      response.end("{}");
    } else if (c.verify && path === c.verify.path)
      response.end(JSON.stringify(c.verify.reply));
    else write(response);
  });
  onTestFinished(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const address = server.address();
  if (!address || !(address instanceof Object))
    throw new Error("Missing TCP oracle address");
  const fetcher = tlsFetch(tls.cert);
  fixture.route.respond = async (request) => {
    const url = new URL(request.url);
    if (url.origin !== c.origin)
      throw new Error("Unexpected original provider origin");
    return fetcher(
      new URL(url.pathname + url.search, `https://127.0.0.1:${address.port}`),
      request,
    );
  };
  return {
    fixture,
    requests,
    reply: (value: BoundaryValue, status = 200) => {
      write = (response) =>
        response.writeHead(status).end(JSON.stringify(value));
    },
    hold: () =>
      new Promise<ServerResponse>((resolve) => {
        write = (response) => {
          write = send;
          resolve(response);
        };
      }),
  };
}

async function saved(c: Collection) {
  const o = await oracle(c);
  const view = await configureNativeApiConnector(c.draft);
  const driver = nativeConnectorDriver("api-key", c.draft.providerId);
  const read = (input: Record<string, string> = {}) =>
    driver.invoke(view.connectionId, `provider.${c.resource}.read`, input);
  return { ...o, view, driver, read };
}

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

export function collectionContract(c: Collection) {
  describe(c.provider, () => {
    it("reads the saved collection through the shared form and a cold sealed reload", () =>
      checkReload(c));
    checkResponses(c);
    checkStreams(c);
  });
  return () => saved(c);
}
