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
