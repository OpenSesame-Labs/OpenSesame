import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configureNativeApiConnector } from "@opensesame/app-core/lib/native-api-connectors.js";
import { nativeConnectorDriver } from "@opensesame/app-core/lib/native-connector-drivers.js";
import { tlsFetch } from "@opensesame/app-core/lib/native-s3-backup.test-support.js";
import type { BoundaryValue } from "@opensesame/os-domain";
import { onTestFinished } from "vitest";
import { connectorIntegration } from "./native-connector-integration.test-support.js";

export type Collection = {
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
export async function oracle(c: Collection) {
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

export async function saved(c: Collection) {
  const o = await oracle(c);
  const view = await configureNativeApiConnector(c.draft);
  const driver = nativeConnectorDriver("api-key", c.draft.providerId);
  const read = (input: Record<string, string> = {}) =>
    driver.invoke(view.connectionId, `provider.${c.resource}.read`, input);
  return { ...o, view, driver, read };
}
