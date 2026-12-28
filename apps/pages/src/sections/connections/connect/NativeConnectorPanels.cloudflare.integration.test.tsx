/** @vitest-environment jsdom */
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { collectionContract } from "./native-collection.test-support.js";
import { installConnectorIntegration } from "./native-connector-integration.test-support.js";

installConnectorIntegration();

const apiKey = "cloudflare_private:resource~key";
const first = {
  id: "023e105f4ecef8ad9ca31a8372d0c353",
  name: "example.com",
  account: { id: "owned-account", name: apiKey },
  owner: { name: "Private owner" },
  name_servers: ["alice.ns.cloudflare.com"],
  status: "active",
  verification_key: apiKey,
};
const second = {
  ...first,
  id: "023e105f4ecef8ad9ca31a8372d0c354",
  name: "example.net",
};
const body = {
  success: true,
  errors: [],
  messages: [],
  result: [first, second],
  result_info: {
    page: 1,
    per_page: 20,
    count: 2,
    total_count: 27,
    total_pages: 2,
  },
};
const draft = {
  providerId: "cloudflare",
  displayName: "Cloudflare zones",
  parameters: {},
  credentials: { api_key: apiKey },
};
const invalid = [
  { ...body, success: false },
  { ...body, errors: [{ code: 1001, message: apiKey }] },
  { ...body, errors: undefined },
  { ...body, result: undefined },
  { ...body, result: [{ ...first, id: "" }] },
  { ...body, result: [{ ...first, id: "x".repeat(33) }] },
  { ...body, result: [{ ...first, name: 1 }] },
  { ...body, result: [{ ...first, name: "" }] },
  { ...body, result: [{ ...first, name: "bad\nlabel" }] },
  { ...body, result: [{ ...first, name: "x".repeat(254) }] },
  { ...body, result: [first, first] },
  {
    ...body,
    result: Array.from({ length: 21 }, (_, n) => ({ ...first, id: String(n) })),
  },
  { ...body, result_info: { page: 2 } },
  { ...body, result_info: { per_page: 50 } },
  { ...body, result_info: { count: 3 } },
  { ...body, result_info: { total_count: 1 } },
  { ...body, result_info: { total_pages: 0 } },
  { ...body, result_info: { total_pages: -1 } },
  { ...body, result_info: { count: 1.5 } },
  { ...body, result_info: { total_count: Number.MAX_SAFE_INTEGER + 1 } },
  { ...body, result: [{ ...first, name: apiKey }] },
  { ...body, result: [{ ...first, name: encodeURIComponent(apiKey) }] },
];
collectionContract({
  provider: "Cloudflare",
  draft,
  resource: "zones",
  origin: "https://api.cloudflare.com",
  headers: {
    authorization: `Bearer ${apiKey}`,
    "x-auth-key": undefined,
    "x-auth-email": undefined,
  },
  verify: {
    path: "/client/v4/user/tokens/verify",
    reply: {
      success: true,
      errors: [],
      result: { id: "token-123", status: "active" },
    },
  },
  path: "/client/v4/zones?page=1&per_page=20",
  body,
  streamStart: '{"success":true,"errors":[],"result":[',
  streamField: "name",
  extraInput: ["account.id", "OTHERACCOUNT"],
  preflight: true,
  prepare: async () => {
    await userEvent.click(screen.getByRole("radio", { name: "API Key" }));
  },
  action: "List zones",
  label: "Showing 2 zones from first page",
  rows: ["example.com", "example.net"],
  empty: {
    reply: { success: true, errors: [], result: [] },
    label: "Showing 0 zones from first page",
  },
  single: {
    reply: {
      success: true,
      errors: [],
      result: [{ ...second, name: "<img src=x onerror=alert(1)>" }],
    },
    label: "Showing 1 zone from first page",
    item: { id: second.id, label: "<img src=x onerror=alert(1)>" },
  },
  invalid,
});
