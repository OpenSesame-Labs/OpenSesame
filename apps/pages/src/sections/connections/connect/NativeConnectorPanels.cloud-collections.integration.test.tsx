/** @vitest-environment jsdom */
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { collectionContract } from "./native-collection.test-support.js";
import { installConnectorIntegration } from "./native-connector-integration.test-support.js";

installConnectorIntegration();

function contentfulCollection() {
  const apiKey = "CFPAT-contentful_private:resource~key";
  const first = {
    sys: {
      type: "Space",
      id: "yadj1kx9rmg0",
      version: 3,
      createdBy: { sys: { id: apiKey, type: "Link", linkType: "User" } },
      organization: {
        sys: { id: "private-org", type: "Link", linkType: "Organization" },
      },
    },
    name: "Contentful Example API",
  };
  const second = {
    ...first,
    sys: { ...first.sys, id: "anotherSpace" },
    name: "Documentation",
  };
  const body = {
    sys: { type: "Array" },
    total: 27,
    skip: 0,
    limit: 20,
    items: [first, second],
    pages: { next: `https://other.example/?key=${apiKey}` },
  };
  const draft = {
    providerId: "contentful",
    displayName: "Contentful spaces",
    parameters: {},
    credentials: { api_key: apiKey },
  };
  const invalid = [
    { ...body, sys: { type: "Error", id: "AccessDenied" } },
    { ...body, error: apiKey },
    { ...body, errors: [{ message: apiKey }] },
    { ...body, items: undefined },
    { ...body, items: [{ ...first, sys: { type: "Entry", id: "wrongType" } }] },
    { ...body, items: [{ ...first, sys: { type: "Space", id: "" } }] },
    {
      ...body,
      items: [{ ...first, sys: { type: "Space", id: "x".repeat(257) } }],
    },
    { ...body, items: [{ ...first, name: 1 }] },
    { ...body, items: [{ ...first, name: "" }] },
    { ...body, items: [{ ...first, name: "bad\nlabel" }] },
    { ...body, items: [{ ...first, name: "x".repeat(4097) }] },
    { ...body, items: [first, first] },
    {
      ...body,
      items: Array.from({ length: 21 }, (_, n) => ({
        ...first,
        sys: { type: "Space", id: String(n) },
      })),
    },
    { ...body, skip: 20 },
    { ...body, limit: 100 },
    { ...body, total: 1 },
    { ...body, total: -1 },
    { ...body, total: 1.5 },
    { ...body, total: Number.MAX_SAFE_INTEGER + 1 },
    { ...body, items: [{ ...first, name: apiKey }] },
    { ...body, items: [{ ...first, name: encodeURIComponent(apiKey) }] },
  ];
  collectionContract({
    provider: "Contentful",
    draft,
    resource: "spaces",
    origin: "https://api.contentful.com",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "x-contentful-organization": undefined,
    },
    verify: {
      path: "/users/me",
      reply: {
        email: "operator@example.test",
        sys: { type: "User", id: "user-123" },
      },
    },
    path: "/spaces?limit=20&skip=0",
    body,
    streamStart:
      '{"sys":{"type":"Array"},"total":1,"limit":20,"skip":0,"items":[',
    streamField: "name",
    extraInput: ["organization", "OTHERORG"],
    preflight: true,
    prepare: async () => {
      const api = screen.queryByRole("radio", { name: "API Key" });
      if (api) await userEvent.click(api);
    },
    action: "List spaces",
    label: "Showing 2 of 27 spaces from first page",
    rows: ["Contentful Example API", "Documentation"],
    empty: {
      reply: { ...body, total: 0, items: [] },
      label: "Showing 0 of 0 spaces from first page",
    },
    single: {
      reply: {
        ...body,
        total: 1,
        items: [{ ...second, name: "<img src=x onerror=alert(1)>" }],
      },
      label: "Showing 1 of 1 spaces from first page",
      item: { id: second.sys.id, label: "<img src=x onerror=alert(1)>" },
    },
    invalid,
  });
}
contentfulCollection();

function cloudflareCollection() {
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
      result: Array.from({ length: 21 }, (_, n) => ({
        ...first,
        id: String(n),
      })),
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
}
cloudflareCollection();
