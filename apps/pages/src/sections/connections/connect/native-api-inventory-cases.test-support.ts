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
