import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEVICE_CONNECTOR_KEYS,
  readDeviceRows,
} from "@opensesame/app-core/lib/device-connector-records.js";
import {
  kvFlush,
  kvForgetAll,
  kvHydrate,
} from "@opensesame/app-core/lib/kv.js";
import { nativeConnectorDriver } from "@opensesame/app-core/lib/native-connector-drivers.js";
import { tlsFetch } from "@opensesame/app-core/lib/native-s3-backup.test-support.js";
import { localVaultSessionGuard } from "@opensesame/app-core/lib/secret-backends/local-vault-port.js";
import {
  deferred,
  runtimeFixture,
} from "@opensesame/app-core/lib/secret-backends/runtime.test-support.js";
import {
  type TailscaleBrowserNode,
  TailscaleNativeHTTPConfiguration,
  bindTailscaleBrowserNode,
} from "@opensesame/app-core/lib/tailscale/browser-node-port.js";
import { openBrowserNodeState } from "@opensesame/app-core/lib/tailscale/browser-node-store.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import type { BoundaryObject, BoundaryValue } from "@opensesame/os-domain";
import { vi } from "vitest";
import { createActivation } from "../../../modules/activation.js";
import { bindNativeApiRuntime } from "../../../modules/connectors.external/native-api-runtime.js";
import { bindNativeRuntime } from "../../../modules/connectors.external/native-runtime.js";
import { createTestContext } from "../../../modules/test-context.js";

export const stripeKey = "stripe-owned:read-only~credential";
export const stripeOrigin = "https://api.stripe.com";
export const stripeBalance = {
  object: "balance",
  livemode: false,
  available: [{ amount: 1500, currency: "usd", source_types: { card: 1500 } }],
  pending: [{ amount: -7, currency: "jpy" }],
};
export const stripeDraft = {
  providerId: "stripe",
  displayName: "Read-only account balance",
  parameters: {},
  credentials: { api_key: stripeKey },
};

const stripeContract: PaymentOracleContract = {
  origin: stripeOrigin,
  authorization: `Bearer ${stripeKey}`,
  headers: { "stripe-version": "2026-09-30.endive" },
  absentHeaders: ["stripe-account"],
  reply: stripeBalance,
};
type PaymentOracleContract = {
  origin: string;
  authorization: string;
  headers: Record<string, string>;
  absentHeaders: string[];
  reply: BoundaryValue;
};

function certificate() {
  const directory = mkdtempSync(join(tmpdir(), "stripe-native-balance-"));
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
    directory,
    key: readFileSync(join(directory, "key.pem")),
    cert: readFileSync(join(directory, "cert.pem")),
  };
}

function routeOracle(
  tls: ReturnType<typeof certificate>,
  expectedPath: string | readonly string[],
  contract: PaymentOracleContract,
) {
  const requests: { authorized: boolean; path: string; emptyBody: boolean }[] =
    [];
  let respond = (response: ServerResponse) =>
    response.end(JSON.stringify(contract.reply));
  const server = createServer(tls, async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const authorized =
      request.method === "GET" &&
      [expectedPath].flat().some((path) => path === request.url) &&
      request.headers.authorization === contract.authorization &&
      Object.entries(contract.headers).every(
        ([name, value]) => request.headers[name] === value,
      ) &&
      contract.absentHeaders.every(
        (name) => request.headers[name] === undefined,
      ) &&
      request.headers.cookie === undefined;
    const emptyBody = Buffer.concat(chunks).length === 0;
    requests.push({ authorized, path: request.url ?? "", emptyBody });
    response.setHeader("content-type", "application/json");
    if (!authorized || !emptyBody) {
      response.writeHead(401);
      response.end(JSON.stringify({ error: { message: stripeKey } }));
      return;
    }
    respond(response);
  });
  return {
    server,
    requests,
    reply(body: BoundaryValue, status = 200) {
      respond = (response) => {
        response.writeHead(status);
        return response.end(JSON.stringify(body));
      };
    },
    hold() {
      const arrived = deferred<void>();
      const closed = deferred<void>();
      respond = (response) => {
        response.once("close", () => closed.resolve());
        response.write('{"object":"balance","available":[');
        arrived.resolve();
        return response;
      };
      return { arrived: arrived.promise, closed: closed.promise };
    },
  };
}

/** Match the production controller's captured vault-owner transport lifetime. */
function bindOracleOwner(lifetime: AbortController) {
  const owner = localVaultSessionGuard(vaultStore);
  // The real browser-node controller terminates its transport on owner withdrawal.
  const releaseOwner = vaultStore.subscribe(() => {
    try {
      owner.current();
    } catch {
      lifetime.abort();
    }
  });
  return () => {
    releaseOwner();
    owner.close();
  };
}

function oracleFetch(
  ca: Uint8Array,
  port: number,
  contract: PaymentOracleContract,
  signal: AbortSignal,
) {
  const fetcher = tlsFetch(ca);
  return vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const source = new Request(input, init);
    const request = new Request(source, {
      signal: AbortSignal.any([source.signal, signal]),
    });
    signal.throwIfAborted();
    if (new URL(request.url).origin !== contract.origin)
      throw new Error("Unexpected provider origin");
    const response = await fetcher(
      new URL(
        new URL(request.url).pathname + new URL(request.url).search,
        `https://127.0.0.1:${port}`,
      ),
      request,
    );
    signal.throwIfAborted();
    return response;
  });
}

/** Independent HTTPS route/auth oracle behind the real captured native transport boundary. */
export async function stripeOracle(
  expectedPath: string | readonly string[] = "/v1/balance",
  contract: PaymentOracleContract = stripeContract,
) {
  const storage = await runtimeFixture();
  const tls = certificate();
  const oracle = routeOracle(tls, expectedPath, contract);
  const { server } = oracle;
  await once(server.listen(0, "127.0.0.1"), "listening");
  const address = server.address();
  if (!address || !(address instanceof Object))
    throw new Error("TLS oracle address missing");
  const lifetime = new AbortController();
  const releaseOwner = bindOracleOwner(lifetime);
  const fetch = oracleFetch(tls.cert, address.port, contract, lifetime.signal);
  const snapshot: ReturnType<TailscaleBrowserNode["snapshot"]> = {
    status: "connected",
    hostname: "stripe-browser",
    controlURL: "https://controlplane.tailscale.com",
    authURL: "",
    addresses: ["100.64.0.3"],
    peerCount: 1,
    failure: "",
  };
  const node: TailscaleBrowserNode = {
    captureNativeHTTP: () => ({
      fetch,
      signal: lifetime.signal,
      assertCurrent: () => lifetime.signal.throwIfAborted(),
    }),
    snapshot: () => snapshot,
    subscribe: () => () => {},
    start: async () => {},
    stop: () => lifetime.abort(),
    forget: async () => {},
    login() {},
    get: async () => {
      throw new Error("No peer probe in this test");
    },
  };
  await openBrowserNodeState(
    {
      hostname: "stripe-browser",
      controlURL: "https://controlplane.tailscale.com",
      nativeHTTP: TailscaleNativeHTTPConfiguration.parse({
        version: 1,
        exitNodeID: "approved-exit",
        trustMode: "public",
        targets: [{ origin: contract.origin, prefixes: ["203.0.113.0/24"] }],
      }),
    },
    vaultStore.getSnapshot().tomb,
    () => {
      if (!vaultStore.isUnlocked()) throw new Error("Vault locked");
    },
  );
  const release = bindTailscaleBrowserNode(node);
  const context = createTestContext();
  const activation = createActivation(context.ctx, "connectors.external");
  bindNativeRuntime(context.ctx, activation);
  bindNativeApiRuntime(activation);
  const browser = vi
    .spyOn(globalThis, "fetch")
    .mockRejectedValue(new Error("Browser fallback forbidden"));
  return {
    storage,
    ...oracle,
    fetch,
    browser,
    context,
    activation,
    lifetime,
    async close() {
      releaseOwner();
      activation.dispose();
      lifetime.abort();
      release();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(tls.directory, { recursive: true, force: true });
      await storage.close();
    },
  };
}

export const keyID = "rzp_test_ownedKeyID";
export const keySecret = "razorpay-owned:separate~secret";
export const wireCredential = btoa(`${keyID}:${keySecret}`);
export const payment = {
  entity: "payment",
  id: "pay_first",
  status: "captured",
  currency: "INR",
  amount: 1500,
};
export const payments = { entity: "collection", count: 1, items: [payment] };
export const razorpayDraft = {
  providerId: "razorpay",
  displayName: "Read-only payments",
  parameters: {},
  credentials: { api_key: keyID, key_secret: keySecret },
};

export const paymentPath = "/v1/payments?count=20&skip=0";
export const razorpayOracle = () =>
  stripeOracle(paymentPath, {
    origin: "https://api.razorpay.com",
    authorization: `Basic ${wireCredential}`,
    headers: {},
    absentHeaders: ["x-razorpay-account", "stripe-version"],
    reply: payments,
  });
export const malformedBalances: BoundaryObject[] = [
  { ...stripeBalance, object: "account" },
  { ...stripeBalance, livemode: "false" },
  { ...stripeBalance, available: null },
  { ...stripeBalance, pending: [{ amount: 0.5, currency: "usd" }] },
  {
    ...stripeBalance,
    available: [{ amount: Number.MAX_SAFE_INTEGER + 1, currency: "usd" }],
  },
  { ...stripeBalance, available: [{ amount: 1, currency: "USD" }] },
  { ...stripeBalance, available: [{ amount: 1, currency: stripeKey }] },
  {
    ...stripeBalance,
    pending: [
      { amount: 1, currency: "usd" },
      { amount: 2, currency: "usd" },
    ],
  },
  {
    ...stripeBalance,
    pending: Array.from({ length: 51 }, () => ({ amount: 1, currency: "usd" })),
  },
  { ...stripeBalance, error: { message: stripeKey } },
];
const invalidPayment = (fields: BoundaryObject) => ({
  ...payments,
  items: [{ ...payment, ...fields }],
});
export const malformedPayments: BoundaryObject[] = [
  { ...payments, entity: "account" },
  { ...payments, count: "1" },
  { ...payments, count: 0 },
  { ...payments, count: -1 },
  { ...payments, items: null },
  invalidPayment({ entity: "refund" }),
  invalidPayment({ id: keyID }),
  invalidPayment({ status: "unknown" }),
  invalidPayment({ currency: "inr" }),
  invalidPayment({ amount: "1500" }),
  invalidPayment({ amount: 1.5 }),
  invalidPayment({ amount: -1 }),
  invalidPayment({ amount: Number.MAX_SAFE_INTEGER + 1 }),
  { ...payments, count: 2, items: [payment, payment] },
  {
    ...payments,
    count: 21,
    items: Array.from({ length: 21 }, (_, i) => ({
      ...payment,
      id: `pay_item${i}`,
    })),
  },
  { ...payments, error: { description: keySecret } },
];

export const privateFields = {
  email: "private@example.test",
  contact: "private-contact",
  card: "private-card",
  bank: "private-bank",
  upi: "private-upi",
  notes: "private-notes",
};
const privatePayment = {
  ...payment,
  ...privateFields,
  card: { number: privateFields.card },
  upi: { vpa: privateFields.upi },
  notes: { private: privateFields.notes },
};
export const privatePayments = { ...payments, items: [privatePayment] };
export async function reloadPayment(providerId: string, operation: string) {
  await kvFlush();
  kvForgetAll();
  await kvHydrate([...DEVICE_CONNECTOR_KEYS]);
  const row = readDeviceRows().find((entry) => entry.providerId === providerId);
  if (!row) throw new Error(`Missing sealed ${providerId} connection`);
  const driver = nativeConnectorDriver("api-key", providerId);
  await driver.verify(row.connectionId);
  return driver.invoke(row.connectionId, operation, {});
}

export const forbiddenOperations = {
  stripe: [
    "provider.charge.create",
    "provider.payout.create",
    "provider.balance.write",
  ],
  razorpay: [
    "provider.payment.capture",
    "provider.refunds.create",
    "provider.issuing-cards.read",
  ],
};
