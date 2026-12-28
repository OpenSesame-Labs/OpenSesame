/** @vitest-environment jsdom */

import { configureNativeApiConnector } from "@opensesame/app-core/lib/native-api-connectors.js";
import {
  nativeApiFingerprint,
  nativeApiTarget,
} from "@opensesame/app-core/lib/native-api-target.js";
import {
  loadNativeConnectorRecord,
  updateNativeConnector,
} from "@opensesame/app-core/lib/native-connector-store.js";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { collectionContract } from "./native-collection.test-support.js";
import { installConnectorIntegration } from "./native-connector-integration.test-support.js";

installConnectorIntegration();

const apiKey = "algolia_private:resource~key";
const applicationId = "RESOURCE123";
const first = {
  name: "<img src=x onerror=alert(1)>",
  createdAt: "2026-10-01T00:00:00Z",
  updatedAt: "2026-10-17T00:00:00Z",
  entries: 100,
  dataSize: 1000,
  fileSize: 2000,
  lastBuildTimeS: 3,
  numberOfPendingTasks: 0,
  pendingTask: false,
  replicas: [apiKey],
};
const second = { ...first, name: "products_public", replicas: [] };
const body = { nbPages: 19, items: [first, second] };
const draft = {
  providerId: "algolia",
  displayName: "Search indices",
  parameters: { application_id: applicationId },
  credentials: { api_key: apiKey },
};
const invalid = [
  { nbPages: 1, items: [{ name: 1 }] },
  { nbPages: 1, items: [{ name: "" }] },
  { nbPages: 0, items: [first] },
  { nbPages: 1, items: [first, first] },
  { nbPages: 1, items: [{ name: "bad\nlabel" }] },
  { nbPages: 1, items: [{ name: "x".repeat(4097) }] },
  {
    nbPages: 1,
    items: Array.from({ length: 21 }, (_, index) => ({ name: String(index) })),
  },
  { nbPages: -1, items: [first] },
  { nbPages: 1.5, items: [first] },
  { nbPages: Number.MAX_SAFE_INTEGER + 1, items: [first] },
  { nbPages: 1, items: [first], status: 403, message: apiKey },
  { nbPages: 1, items: [{ name: apiKey }] },
  { nbPages: 1, items: [{ name: encodeURIComponent(apiKey) }] },
];
const saved = collectionContract({
  provider: "Algolia",
  draft,
  resource: "indices",
  origin: "https://resource123-dsn.algolia.net",
  headers: {
    "x-algolia-api-key": apiKey,
    "x-algolia-application-id": applicationId,
    authorization: undefined,
  },

  path: "/1/indexes?page=0&hitsPerPage=20",
  body,
  streamStart: '{"items":[',
  streamField: "name",
  extraInput: ["application_id", "OTHERAPP"],
  preflight: true,
  prepare: async () => {
    expect(document.body.textContent).toContain("re-enter its API key");
    await userEvent.type(
      screen.getByLabelText("Application ID"),
      applicationId,
    );
  },
  action: "List indices",
  label: "Showing 2 indices from first page",
  rows: ["<img src=x onerror=alert(1)>", "products_public"],
  empty: {
    reply: { nbPages: 0, items: [] },
    label: "Showing 0 indices from first page",
  },
  single: {
    reply: { items: [second] },
    label: "Showing 1 index from first page",
    item: { id: "products_public", label: "products_public" },
  },
  invalid,
});
it("keeps legacy credentials sealed until explicit bounded retest of the same connection succeeds", async () => {
  const s = await saved();
  const target = nativeApiTarget("algolia", draft.parameters);
  const verify = target.profile.verify;
  if (!verify) throw new Error("Missing verification fixture");
  const oldVerify = { ...verify, url: verify.url.split("?")[0] };
  const fingerprint = await nativeApiFingerprint({
    ...target,
    profile: { ...target.profile, verify: oldVerify },
  });
  const legacy = await updateNativeConnector(
    s.view.connectionId,
    {
      revision: s.view.revision,
      fingerprint: s.view.fingerprint,
    },
    target.classification,
    (record) => {
      const proof = record.privateState.verification;
      const grant = record.privateState.grants.app;
      if (!proof || !grant) throw new Error("Missing legacy authority fixture");
      record.configuration.fingerprint = fingerprint;
      proof.fingerprint = fingerprint;
      grant.fingerprint = fingerprint;
      return record;
    },
  );
  const id = legacy.connectionId;
  const original = loadNativeConnectorRecord(id);
  expect(original?.privateState.credentials.api_key).toBe(apiKey);
  await expect(s.read()).rejects.toThrow("Provider contract changed");
  await expect(s.driver.verify(id)).rejects.toThrow(
    "Provider contract changed",
  );
  const retry = { ...draft, connectionId: id, revision: legacy.revision };
  await expect(
    configureNativeApiConnector({ ...retry, credentials: {} }),
  ).rejects.toThrow("required provider credentials");
  expect(loadNativeConnectorRecord(id)).toEqual(original);
  expect(s.requests).toHaveLength(1);
  const reverified = await configureNativeApiConnector(retry);
  expect(reverified.connectionId).toBe(id);
  expect(reverified.fingerprint).toBe(await nativeApiFingerprint(target));
  expect(reverified.fingerprint).not.toBe(fingerprint);
  await s.fixture.reload();
  const names = (await s.read()).items.map((item) => item.id);
  expect(names).toEqual([first.name, second.name]);
  expect(s.requests).toHaveLength(3);
});
