import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect } from "vitest";
import { ciCloudContracts } from "./native-api-ci-cloud.test-support.js";
import {
  type PrimaryContract,
  primaryKey,
} from "./native-api-primary.test-support.js";

export const catalogResources: PrimaryContract[] = [
  {
    id: "netlify",
    name: "Netlify",
    origin: "https://api.netlify.com",
    authorization: `Bearer ${primaryKey}`,
    parameters: {},
    verifyPath: "/api/v1/sites?per_page=20",
    readPath: "/api/v1/sites?page=1&per_page=20",
    verifyReply: [{ id: "site_owned", name: "Documentation" }],
    reply: [
      {
        id: "site_owned",
        name: "Documentation",
        password: "private-password",
        build_settings: { env: { SECRET: "private-env" } },
      },
    ],
    action: "List sites",
    operation: "provider.sites.read",
    resultLabel: "Showing 1 sites from first page",
  },
  {
    id: "render",
    name: "Render",
    origin: "https://api.render.com",
    authorization: `Bearer ${primaryKey}`,
    parameters: {},
    verifyPath: "/v1/owners?limit=20",
    readPath: "/v1/owners?limit=20",
    verifyReply: [{ owner: { id: "tea_owned", name: "Team", type: "team" } }],
    reply: [
      {
        owner: {
          id: "tea_owned",
          name: "Team",
          type: "team",
          email: "private@example.test",
        },
        cursor: "private-cursor",
      },
    ],
    action: "List workspaces",
    operation: "provider.workspaces.read",
    resultLabel: "Showing 1 workspaces from first page",
  },
  {
    id: "newsapi",
    name: "NewsAPI",
    origin: "https://newsapi.org",
    headers: { "x-api-key": primaryKey },
    parameters: {},
    verifyPath: "/v2/top-headlines/sources",
    readPath: "/v2/top-headlines/sources",
    verifyReply: { status: "ok", sources: [] },
    reply: {
      status: "ok",
      sources: [
        {
          id: "owned-news",
          name: "Newsroom",
          description: "private-description",
          url: "https://discard.test",
        },
      ],
    },
    action: "List news sources",
    operation: "provider.sources.read",
    resultLabel: "Showing 1 of 1 returned news sources",
  },
  {
    id: "gitlab",
    name: "GitLab",
    origin: "https://gitlab.com",
    authorization: `Bearer ${primaryKey}`,
    parameters: {},
    verifyPath: "/api/v4/user",
    readPath: "/api/v4/projects?membership=true&simple=true&per_page=20&page=1",
    verifyReply: { id: 1, username: "Owned" },
    reply: [
      {
        id: 17,
        name: "Client",
        http_url_to_repo: "https://discard.test",
        ci_config_path: "private-ci",
      },
    ],
    action: "List membership projects",
    operation: "provider.projects.read",
    resultLabel: "Showing 1 membership projects from first page",
  },
];

export const remountedResources: PrimaryContract[] = [
  {
    id: "lemma",
    name: "Lemma",
    origin: "https://api.getlemma.com",
    authorization: `Bearer ${primaryKey}`,
    parameters: {},
    verifyPath: "/v0/entities",
    readPath: "/v0/entities",
    verifyReply: { data: [], has_next: false, cursor: null },
    reply: {
      data: [
        {
          id: "entity_k7mXp2vR9nTfBw4s",
          name: "Riverside Family Medicine",
          npi: "1234567890",
          address: { line1: "private-street" },
          structure: "professional_llc",
          balance: "private-balance",
        },
      ],
      has_next: true,
      cursor: "https://untrusted.example/next",
    },
    action: "List entities",
    operation: "provider.entities.read",
    resultLabel: "Showing 1 entities from first page",
  },
  {
    id: "dovetail",
    name: "Dovetail",
    origin: "https://dovetail.com",
    authorization: `Bearer ${primaryKey}`,
    parameters: {},
    verifyPath: "/api/v1/token/info",
    readPath: "/api/v1/projects?page%5Blimit%5D=20",
    verifyReply: { id: "owned-token" },
    reply: {
      data: [
        {
          id: "research-1",
          title: "Research",
          type: "project",
          deleted: false,
          author: { name: "private-person" },
          url: "https://private.example",
        },
        {
          id: "deleted-project",
          title: "private-deleted",
          type: "project",
          deleted: true,
        },
      ],
      page: {
        total_count: 100,
        has_more: true,
        next_cursor: "https://untrusted.example",
      },
    },
    action: "List projects",
    operation: "provider.projects.read",
    resultLabel: "Showing 1 active projects from first page",
  },
];

export const messagingInventories: PrimaryContract[] = [
  {
    id: "messagebird",
    name: "MessageBird",
    origin: "https://rest.messagebird.com",
    authorization: `AccessKey ${primaryKey}`,
    headers: { accept: "application/json" },
    verifyHeaders: {},
    parameters: {},
    verifyPath: "/balance",
    verifyReply: { amount: 10, type: "prepaid", currency: "EUR" },
    readPath: "/messages?limit=20&offset=0",
    reply: {
      offset: 0,
      limit: 20,
      count: 1,
      totalCount: 21,
      items: [
        {
          id: "message-owned",
          direction: "mt",
          body: "private-body",
          originator: "private-phone",
          recipients: { items: ["private-phone"] },
          price: { amount: 50 },
        },
      ],
      links: { next: "https://private-webhook.example" },
    },
    action: "List messages",
    operation: "provider.messages.read",
    resultLabel: "Showing 1 messages from first page",
  },
  {
    id: "telegram",
    name: "Telegram",
    origin: "https://api.telegram.org",
    headers: { accept: "application/json" },
    verifyHeaders: {},
    parameters: {},
    verifyPath: `/bot${encodeURIComponent(primaryKey)}/getMe`,
    verifyReply: {
      ok: true,
      result: { id: 42, username: "OwnedBot", is_bot: true },
    },
    readPath: `/bot${encodeURIComponent(primaryKey)}/getMyCommands`,
    reply: {
      ok: true,
      result: [
        {
          command: "help",
          description: "Help & reference",
          private: "private-body",
        },
      ],
    },
    action: "List default bot commands",
    operation: "provider.bot-commands.read",
    resultLabel: "Showing 1 of 1 returned default bot commands",
  },
];

export const serviceInventories: PrimaryContract[] = [
  {
    id: "brevo",
    name: "Brevo",
    origin: "https://api.brevo.com",
    headers: { "api-key": primaryKey },
    parameters: {},
    verifyPath: "/v3/account",
    verifyReply: { email: "owned@example.test" },
    readPath: "/v3/contacts/lists?limit=20&offset=0",
    reply: {
      lists: [
        { id: 53, name: "Production contacts", contacts: ["private-contact"] },
      ],
      count: 1,
    },
    action: "List contact lists",
    operation: "provider.contact-lists.read",
    resultLabel: "Showing 1 contact lists from first page",
  },
  {
    id: "sendgrid",
    name: "SendGrid",
    origin: "https://api.sendgrid.com",
    authorization: `Bearer ${primaryKey}`,
    parameters: {},
    verifyPath: "/v3/scopes",
    verifyReply: { scopes: [] },
    readPath: "/v3/marketing/lists?page_size=20",
    reply: {
      result: [
        {
          id: "abc12312-x3y4-1234-abcd-123qwe456rty",
          name: "Newsletter",
          contact_count: 50,
        },
      ],
      _metadata: { count: 21, next: "https://private-webhook.example" },
    },
    action: "List marketing lists",
    operation: "provider.marketing-lists.read",
    resultLabel: "Showing 1 marketing lists from first page",
  },
  {
    id: "launchdarkly",
    name: "LaunchDarkly",
    origin: "https://app.launchdarkly.com",
    authorization: primaryKey,
    parameters: {},
    verifyPath: "/api/v2/caller-identity",
    verifyReply: { tokenName: "Owned inventory" },
    readPath: "/api/v2/projects?limit=20&offset=0",
    reply: {
      items: [
        {
          key: "project-owned",
          name: "Production",
          environments: [{ apiKey: "private-sdk-key" }],
        },
      ],
      totalCount: 21,
    },
    action: "List projects",
    operation: "provider.projects.read",
    resultLabel: "Showing 1 projects from first page",
  },
];

export async function fill(contract: PrimaryContract) {
  const method = screen.queryByRole("radio", { name: "API Key" });
  if (method) await userEvent.click(method);
  if (contract.id === "plivo")
    await userEvent.type(
      screen.getByLabelText(/Auth ID$/),
      contract.parameters.auth_id,
    );
  const company = screen.queryByLabelText("Company subdomain");
  if (company)
    await userEvent.type(company, contract.parameters.company_domain);
  await userEvent.type(screen.getByLabelText(/API key$/), primaryKey);
  const connect = screen.getByRole("button", { name: /^Verify and connect / });
  if (ciCloudContracts.includes(contract))
    expect(connect).toHaveProperty("disabled", false);
  const labels = new Map([
    ["organization_slug", "Buildkite organization slug"],
    ["project_slug", "CircleCI project slug"],
    ["org_id", "Neon organization ID"],
    ["instance", "Instance"],
    ["api_host", "Mailgun region"],
  ]);
  for (const [key, value] of Object.entries(contract.parameters)) {
    if (key === "company_domain" || key === "auth_id") continue;
    const field = screen.getByLabelText(labels.get(key) ?? key);
    if (field.tagName === "SELECT") await userEvent.selectOptions(field, value);
    else await userEvent.type(field, value);
  }
  if (contract.id === "digitalocean")
    expect(document.body.textContent).toMatch(
      /account:read[\s\S]*droplet:read/,
    );
  expect(connect).toHaveProperty("disabled", false);
  await userEvent.click(connect);
  return screen.findByRole("button", { name: contract.action });
}

export function expectSummary(region: HTMLElement, contract: PrimaryContract) {
  const plivo = contract.id === "plivo";
  expect(within(region).getAllByRole("listitem")).toHaveLength(plivo ? 2 : 1);
  if (plivo) {
    expect(region.textContent).toContain("18135401302");
    expect(region.textContent).toContain("<img src=x onerror=alert(1)>");
  }
  expect(region.querySelector("img, a")).toBeNull();
  for (const hidden of [
    primaryKey,
    "private-contact",
    "private-webhook",
    "private-sdk-key",
    "private-body",
    "private-phone",
    "private-person",
    "private-deleted",
    "private.example",
    "untrusted.example",
    "private-password",
    "private-env",
    "private@example.test",
    "private-cursor",
    "private-description",
    "private-ci",
    "1234567890",
    "private-street",
    "private-balance",
    "professional_llc",
    "private-application",
    "private-cost",
    "private-account",
    "private-error",
    "private-key",
    "10.0.0.1",
    "private-smtp",
    "private-pinned",
    "private-connection",
    "private-alias",
    "private-org",
  ])
    expect(region.textContent).not.toContain(hidden);
}
