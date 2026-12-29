/** @vitest-environment jsdom */
import {
  DEVICE_CONNECTOR_KEYS,
  readDeviceRows,
} from "@opensesame/app-core/lib/device-connector-records.js";
import {
  kvFlush,
  kvForgetAll,
  kvHydrate,
} from "@opensesame/app-core/lib/kv.js";
import {
  type NativeApiConfigureInput,
  configureNativeApiConnector,
} from "@opensesame/app-core/lib/native-api-connectors.js";
import { nativeConnectorDriver } from "@opensesame/app-core/lib/native-connector-drivers.js";
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { declareConnectionsTutorial } from "../tutorial.test-support.js";
import { connectorMount } from "./connector-mount.test-support.js";
import {
  razorpayDraft as draft,
  keyID,
  keySecret,
  payment,
  payments,
  razorpayOracle,
  type stripeOracle,
  wireCredential,
} from "./native-stripe.test-support.js";

declareConnectionsTutorial();
const fixtures: Awaited<ReturnType<typeof stripeOracle>>[] = [];
afterEach(async () => {
  cleanup();
  for (const fixture of fixtures.splice(0).reverse()) await fixture.close();
});
async function oracle() {
  const o = await razorpayOracle();
  fixtures.push(o);
  return o;
}
const mount = connectorMount("razorpay");
async function fill() {
  await userEvent.type(screen.getByLabelText("Razorpay API key"), keyID);
  await userEvent.type(screen.getByLabelText("Key Secret"), keySecret);
  await userEvent.click(
    screen.getByRole("button", { name: "Verify and connect Razorpay" }),
  );
}
it("reaches the common real Settings form, seals/reloads both Basic credentials and reads safe payment summaries over TLS", async () => {
  const o = await oracle();
  mount();
  expect(screen.getAllByRole("heading", { name: "2 Connect" })).toHaveLength(1);
  expect(screen.queryByRole("img", { name: "Not available here" })).toBeNull();
  expect(screen.queryByText(/unavailable under the product/)).toBeNull();
  expect(screen.queryByText("Managed MCP")).toBeNull();
  expect(screen.getByText(/Enter your Key ID/)).toBeTruthy();
  expect(screen.getByLabelText("Razorpay API key")).toHaveProperty(
    "type",
    "password",
  );
  expect(screen.getByLabelText("Key Secret")).toHaveProperty(
    "type",
    "password",
  );
  await fill();
  await screen.findByRole("button", { name: "List payments" });
  expect(screen.getByLabelText("Razorpay API key")).toHaveProperty("value", "");
  expect(screen.getByLabelText("Key Secret")).toHaveProperty("value", "");
  o.reply({
    ...payments,
    items: [
      {
        ...payment,
        email: "private@example.test",
        contact: "private-contact",
        card: { number: "private-card" },
        bank: "private-bank",
        upi: { vpa: "private-upi" },
        notes: { private: "private-notes" },
      },
    ],
  });
  await userEvent.click(screen.getByRole("button", { name: "List payments" }));
  const region = await screen.findByRole("region", {
    name: "Showing 1 payments from first page; amounts in minor units",
  });
  expect(
    within(region)
      .getAllByRole("listitem")
      .map((item) => item.textContent),
  ).toEqual(["pay_first — captured (INR 1500 minor units)"]);
  for (const secret of [
    keyID,
    keySecret,
    wireCredential,
    "private@example.test",
    "private-contact",
    "private-card",
    "private-bank",
    "private-upi",
    "private-notes",
  ])
    expect(region.textContent).not.toContain(secret);
  for (const secret of [keyID, keySecret, wireCredential]) {
    expect([...o.storage.files.values()].join()).not.toContain(secret);
    expect(JSON.stringify(readDeviceRows())).not.toContain(secret);
  }
  await kvFlush();
  kvForgetAll();
  await kvHydrate([...DEVICE_CONNECTOR_KEYS]);
  const row = readDeviceRows().find((entry) => entry.providerId === "razorpay");
  if (!row) throw new Error("Missing sealed Razorpay connection");
  const driver = nativeConnectorDriver("api-key", "razorpay");
  await driver.verify(row.connectionId);
  expect(
    await driver.invoke(row.connectionId, "provider.payments.read", {}),
  ).toMatchObject({ items: [{ id: "pay_first" }] });
  expect(
    o.requests.every(
      (request) =>
        request.authorized &&
        request.emptyBody &&
        request.path === "/v1/payments?count=20&skip=0",
    ),
  ).toBe(true);
  expect(o.context.egressCalls).toEqual([]);
  expect(o.browser).not.toHaveBeenCalled();
});
it.each([401, 403])(
  "renders an accurate HTTP%s failure on the real Settings form without saving credentials or reflected errors",
  async (status) => {
    const o = await oracle();
    o.reply(
      { error: { description: `${keyID} ${keySecret} ${wireCredential}` } },
      status,
    );
    const page = mount();
    await fill();
    await screen.findByRole("img", {
      name:
        status === 401
          ? /Provider authorization was refused/
          : /Provider permissions do not allow/,
    });
    expect(readDeviceRows().some((row) => row.providerId === "razorpay")).toBe(
      false,
    );
    expect(page.onFlash).toHaveBeenCalledExactlyOnceWith({
      tone: "err",
      text:
        status === 401
          ? "Provider authorization was refused; verify or replace the saved credential"
          : "Provider permissions do not allow this operation",
    });
    for (const secret of [keyID, keySecret, wireCredential]) {
      expect(document.body.textContent).not.toContain(secret);
      expect(JSON.stringify(page.onFlash.mock.calls)).not.toContain(secret);
    }
    expect(o.browser).not.toHaveBeenCalled();
  },
);
it("requires both credentials and never accepts secret material as public configuration", async () => {
  const o = await oracle();
  const missingCredentials: NativeApiConfigureInput["credentials"][] = [
    { api_key: keyID },
    { key_secret: keySecret },
  ];
  for (const credentials of missingCredentials)
    await expect(
      configureNativeApiConnector({ ...draft, credentials }),
    ).rejects.toThrow("required provider credentials");
  await expect(
    configureNativeApiConnector({
      ...draft,
      parameters: { key_secret: keySecret },
    }),
  ).rejects.toThrow("public configuration");
  expect(o.requests).toEqual([]);
});
