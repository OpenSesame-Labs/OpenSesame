import { catalogProvider } from "@opensesame/app-core/lib/connector-catalog.js";
import { readDeviceRows } from "@opensesame/app-core/lib/device-connector-records.js";
import { deviceConnection } from "@opensesame/app-core/lib/device-connectors.js";
import { readNativeConnector } from "@opensesame/app-core/lib/native-connector-store.js";
import { configureNativeS3 } from "@opensesame/app-core/lib/native-s3.js";
/** @vitest-environment jsdom */
import type { BoundaryValue } from "@opensesame/os-domain";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { expect, it, vi } from "vitest";
import {
  catalogConnectorAction,
  preferredCatalogConnection,
} from "../catalog-connector-action.js";
import { declareConnectionsTutorial } from "../tutorial.test-support.js";
import { mountConnectorSettings } from "./connector-mount.test-support.js";
import { NativeConnectorPanels } from "./NativeConnectorPanels.js";
import {
  connectorIntegration,
  installConnectorIntegration,
} from "./native-connector-integration.test-support.js";
import { nativeS3Descriptor } from "./native-s3-descriptor.js";

declareConnectionsTutorial();
installConnectorIntegration();

/**
 * The provider as the Connections page builds it: the id is the one in the
 * address, which is an alias (`aws-secrets-manager`) as often as the catalog id.
 */
function aws(id: string) {
  const found = catalogProvider(id);
  if (!found) throw new Error(`AWS catalog row required: ${id}`);
  return { ...found, id };
}
const json = (body: BoundaryValue, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/x-amz-json-1.1" },
  });

const button = (name: string) => screen.getByRole("button", { name });
const open = (name: string) =>
  userEvent.click(screen.getByText(name, { selector: "summary" }));
const field = (label: string, value: string) =>
  userEvent.type(screen.getByLabelText(label), value);

function mount(
  provider: ReturnType<typeof aws>,
  connection: ReturnType<typeof deviceConnection> = null,
) {
  const onFlash = vi.fn();
  render(
    <MemoryRouter>
      <NativeConnectorPanels
        provider={provider}
        connection={connection}
        onFlash={onFlash}
        onChanged={vi.fn()}
      />
    </MemoryRouter>,
  );
  return onFlash;
}

function setup(id: string, ...replies: Response[]) {
  const fixture = connectorIntegration();
  fixture.route.respond = async () => {
    const reply = replies.shift();
    if (!reply) throw new Error("No AWS fixture response");
    return reply;
  };
  const onFlash = mount(aws(id));
  async function refused() {
    await waitFor(() =>
      expect(onFlash).toHaveBeenCalledWith(
        expect.objectContaining({ tone: "err" }),
      ),
    );
    expect(readDeviceRows()).toEqual([]);
  }
  const disk = () => [...fixture.disk.files.values()].join();
  const headers = (index: number) =>
    new Headers(fixture.requests[index]?.headers);
  return { onFlash, refused, disk, headers, requests: fixture.requests };
}

async function verify(
  name: string,
  secret: string,
  key = "AKIAIOSFODNN7EXAMPLE",
) {
  await field("Access key ID", key);
  await field("Secret access key", secret);
  await userEvent.click(button(`Verify and connect ${name}`));
}

async function verified(kind: string) {
  await waitFor(() => expect(readDeviceRows()).toHaveLength(1));
  const row = readDeviceRows()[0];
  if (!row) throw new Error("Verified row required");
  expect(readNativeConnector(row.connectionId)).toMatchObject({
    status: "connected",
    identity: { kind, assurance: "credential-valid" },
  });
  const connection = deviceConnection(row.connectionId);
  if (!connection) throw new Error("Verified connection required");
  return connection;
}

it("offers AWS Secrets Manager as a browser connection, not a companion", () => {
  connectorIntegration();
  for (const id of [
    "aws",
    "aws-ps",
    "aws-secrets-manager",
    "aws-parameter-store",
    "aws-sts",
  ]) {
    const action = catalogConnectorAction(aws(id), null);
    expect(action).toMatchObject({ kind: "connect", method: "api-key" });
    if (id === "aws") expect(action.glyph).toBe("plus");
  }
});

it("verifies a signed Secrets Manager list, then lists names and reads one value once", async () => {
  const list = () => json({ SecretList: [{ Name: "prod/db" }] });
  const { requests, headers, disk } = setup(
    "aws-secrets-manager",
    list(),
    list(),
    json({ SecretString: "hunter2-value" }),
  );
  expect(screen.getByLabelText("Region")).toHaveProperty("value", "us-east-1");
  expect(screen.queryByLabelText(/endpoint|origin/i)).toBeNull();
  await verify("AWS Secrets Manager", "private-signing-key");
  const connection = await verified("region");
  const request = requests[0];
  expect(request?.url).toBe("https://secretsmanager.us-east-1.amazonaws.com/");
  expect(headers(0).get("Authorization")).toMatch(
    /^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\/\d{8}\/us-east-1\/secretsmanager\/aws4_request/,
  );
  expect(headers(0).get("x-amz-target")).toBe("secretsmanager.ListSecrets");
  // The key was sealed, and the form no longer holds it.
  expect(screen.getByLabelText("Secret access key")).toHaveProperty(
    "value",
    "",
  );
  expect(disk()).not.toContain("private-signing-key");

  await open("List secret names");
  await userEvent.click(button("List secret names"));
  expect(await screen.findByText("prod/db")).toBeTruthy();
  await open("Read a secret value");
  await field("Secret name", "prod/db");
  await userEvent.click(button("Read a secret value"));
  await waitFor(() => expect(requests).toHaveLength(3));
  expect(headers(2).get("x-amz-target")).toBe("secretsmanager.GetSecretValue");
  // The value is shown on request and is not on disk.
  expect(disk()).not.toContain("hunter2-value");
  expect(
    catalogConnectorAction(aws("aws-secrets-manager"), connection),
  ).toMatchObject({
    kind: "configure",
  });
});

it("says a refused key is refused, saves nothing, and never echoes what AWS wrote", async () => {
  const { onFlash, refused, headers } = setup(
    "aws-parameter-store",
    json(
      {
        __type: "UnrecognizedClientException",
        message: "echo: arn:aws:iam::123456789012:user/secret-owner",
      },
      400,
    ),
  );
  await verify("AWS Parameter Store", "wrong-key");
  await refused();
  const shown = JSON.stringify(onFlash.mock.calls);
  expect(shown).toContain("authorization was refused");
  expect(shown).not.toContain("secret-owner");
  expect(headers(0).get("x-amz-target")).toBe("AmazonSSM.DescribeParameters");
});

const provider = aws("s3");
const xml =
  '<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>test-bucket</Name><Prefix/><IsTruncated>false</IsTruncated><Contents><Key>sealed/document</Key></Contents></ListBucketResult>';

it("offers S3's compiled road before its runtime driver activates", () => {
  // The descriptor built with an explicit refusal keeps its unavailable shape.
  const descriptor = nativeS3Descriptor(provider, false);
  expect(descriptor.methods[0]).toMatchObject({
    id: "api-key",
    available: false,
  });
  // The catalog card reads the compiled contract, not the driver's
  // registration state: a fresh session offers the road this device can take.
  expect(catalogConnectorAction(provider, null)).toMatchObject({
    kind: "connect",
    glyph: "plus",
    method: "api-key",
  });
  mountConnectorSettings(provider);
  expect(screen.getByLabelText("S3 HTTPS service origin")).toBeTruthy();
  expect(screen.getByLabelText("Bucket")).toBeTruthy();
  expect(
    screen.queryByRole("img", {
      name: `${provider.displayName} has no supported browser connection method.`,
    }),
  ).toBeNull();
});

it("disables provider operations for a saved S3 binding after its driver is deactivated", async () => {
  const fixture = connectorIntegration();
  fixture.route.respond = async () => new Response(xml);
  const saved = await configureNativeS3({
    providerId: "s3",
    displayName: "Verified bucket",
    parameters: {
      endpoint: "https://minio.example.test",
      region: "us-east-1",
      bucket: "test-bucket",
      access_key_id: "public-key-id",
    },
    credentials: { secret_access_key: "private-signing-key" },
  });
  const connection = deviceConnection(saved.connectionId);
  if (!connection) throw new Error("Verified bucket required");
  fixture.activation.dispose();
  mount(provider, connection);
  expect(button("Verify S3-compatible bucket access")).toHaveProperty(
    "disabled",
    true,
  );
  for (const name of [
    "Check S3-compatible bucket access",
    "List object keys",
  ]) {
    await open(name);
    expect(button(name)).toHaveProperty("disabled", true);
  }
  expect(fixture.requests).toHaveLength(1);
});

it("uses a signed bucket permission check and prefers its verified binding over a legacy saved row", async () => {
  const { refused, headers, disk } = setup(
    "s3",
    new Response("denied", { status: 403 }),
    new Response(xml),
    new Response(xml),
  );
  expect(screen.queryByLabelText("Connector name")).toBeNull();
  await field("S3 HTTPS service origin", "https://minio.example.test");
  await field("Bucket", "test-bucket");
  await verify("S3-compatible bucket", "private-signing-key", "public-key-id");
  await refused();
  await userEvent.click(button("Verify and connect S3-compatible bucket"));
  const connection = await verified("bucket");
  expect(headers(1).get("Authorization")).toMatch(/^AWS4-HMAC-SHA256 /);
  await open("List object keys");
  await userEvent.click(button("List object keys"));
  expect(await screen.findByText("sealed/document")).toBeTruthy();
  const legacy = {
    ...connection,
    connectionId: "s3_legacy_configuration",
    connectionRef: "s3://configured",
  };
  expect(catalogConnectorAction(provider, legacy).kind).not.toBe("configure");
  expect(preferredCatalogConnection(provider, [legacy, connection])).toBe(
    connection,
  );
  expect(catalogConnectorAction(provider, connection)).toMatchObject({
    kind: "configure",
    glyph: "ellipsis",
    connectionId: connection.connectionId,
  });
  expect(disk()).not.toContain("private-signing-key");
});
