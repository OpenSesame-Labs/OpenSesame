import {
  type PrimaryContract,
  primaryKey,
} from "./native-api-primary.test-support.js";

function listProvider(name: string, host: string, resource: string) {
  return {
    id: name.toLowerCase(),
    name,
    origin: `https://${host}`,
    parameters: {},
    action: `List ${resource}`,
    operation: `provider.${resource}.read`,
    resultLabel: `Showing 1 ${resource} from first page`,
  };
}

function sharedPath(path: string) {
  return { verifyPath: path, readPath: path };
}

export const ciCloudContracts: PrimaryContract[] = [
  {
    ...listProvider("Buildkite", "api.buildkite.com", "pipelines"),
    authorization: `Bearer ${primaryKey}`,
    parameters: { organization_slug: "owned-org" },
    verifyPath: "/v2/access-token",
    readPath: "/v2/organizations/owned-org/pipelines?page=1&per_page=20",
    verifyReply: { uuid: "owned-token" },
    reply: [
      {
        id: "pipeline-owned",
        name: "Release",
        env: { SECRET: "private-env" },
        provider: { webhook_url: "private-webhook" },
      },
    ],
  },
  {
    ...listProvider("CircleCI", "circleci.com", "pipelines"),
    headers: { "circle-token": primaryKey },
    parameters: { project_slug: "gh/owned/project" },
    verifyPath: "/api/v2/me",
    readPath: "/api/v2/project/gh/owned/project/pipeline",
    verifyReply: { login: "owned-user" },
    reply: {
      items: [
        {
          id: "5034460f-c7c4-4c43-9457-de07e2029e7b",
          number: 25,
          state: "errored",
          project_slug: "gh/owned/project",
          errors: [{ type: "config", message: "private-error" }],
          trigger_parameters: { SECRET: "private-env" },
        },
      ],
      next_page_token: null,
    },
    action: "List project pipelines",
    resultLabel: "Showing 1 of 1 returned pipelines from first page",
  },
  {
    ...listProvider("DigitalOcean", "api.digitalocean.com", "droplets"),
    authorization: `Bearer ${primaryKey}`,
    verifyPath: "/v2/account",
    readPath: "/v2/droplets?page=1&per_page=20",
    verifyReply: { account: { email: "owned@example.test" } },
    reply: {
      droplets: [
        {
          id: 3164444,
          name: "web-01",
          networks: { v4: [{ ip_address: "10.0.0.1" }] },
          ssh_keys: ["private-key"],
        },
      ],
      links: { pages: { next: "https://discard.test" } },
      meta: { total: 50 },
    },
    resultLabel: "Showing 1 non-GPU droplets from first page",
  },
  {
    ...listProvider("Doppler", "api.doppler.com", "projects"),
    authorization: `Bearer ${primaryKey}`,
    verifyPath: "/v3/me",
    readPath: "/v3/projects?page=1&per_page=20",
    verifyReply: { workplace: { name: "Owned" } },
    reply: {
      page: 1,
      projects: [
        {
          id: "ed0c2a68b6",
          name: "Compression",
          slug: "compression",
          description: "private-description",
        },
      ],
    },
    action: "List accessible projects",
  },
];

const orgId = "org-spring-garden-12345";
export const dataWorkspaceContracts: PrimaryContract[] = [
  {
    ...listProvider("Neon", "console.neon.tech", "projects"),
    authorization: `Bearer ${primaryKey}`,
    parameters: { org_id: orgId },
    ...sharedPath(`/api/v2/projects?limit=20&org_id=${orgId}`),
    verifyReply: { projects: [] },
    reply: {
      projects: [
        {
          id: "project-owned",
          name: "Production",
          org_id: orgId,
          connection_uri: "private-connection",
        },
      ],
      pagination: { cursor: "opaque" },
    },
  },
  {
    ...listProvider("Pinecone", "api.pinecone.io", "indexes"),
    headers: { "api-key": primaryKey, "x-pinecone-api-version": "2025-04" },
    ...sharedPath("/indexes"),
    verifyReply: { indexes: [] },
    reply: {
      indexes: [
        {
          name: "owned-index",
          host: "private-webhook",
          embed: { model: "private-key" },
        },
      ],
    },
    resultLabel: "Showing 1 of 1 returned indexes",
  },
  {
    ...listProvider("n8n", "owned-workflows.app.n8n.cloud", "workflows"),
    headers: { "x-n8n-api-key": primaryKey },
    parameters: { instance: "owned-workflows" },
    verifyPath: "/api/v1/workflows?limit=1",
    readPath: "/api/v1/workflows?limit=20&excludePinnedData=true",
    verifyReply: { data: [], nextCursor: null },
    reply: {
      data: [
        {
          id: "workflow-owned",
          name: "Release",
          nodes: [{ credentials: { secret: "private-key" } }],
          pinData: { token: "private-pinned" },
        },
      ],
      nextCursor: "opaque",
    },
  },
  {
    ...listProvider("Mailgun", "api.eu.mailgun.net", "domains"),
    authorization: `Basic ${btoa(`api:${primaryKey}`)}`,
    parameters: { api_host: "api.eu.mailgun.net" },
    ...sharedPath("/v4/domains?limit=20&skip=0"),
    verifyReply: { items: [], total_count: 0 },
    reply: {
      items: [
        {
          id: "domain-owned",
          name: "mail.example.test",
          smtp_password: "private-smtp",
          archive_to: "private-webhook",
        },
      ],
      total_count: 1,
    },
  },
];

function plivoAccount(authId: string) {
  const verifyPath = `/v1/Account/${authId}/`;
  return {
    authorization: `Basic ${btoa(`${authId}:${primaryKey}`)}`,
    parameters: { auth_id: authId },
    verifyPath,
    verifyReply: { auth_id: authId },
    readPath: `${verifyPath}Number/?limit=20&offset=0`,
  };
}

export const plivoContracts: PrimaryContract[] = [
  {
    ...listProvider("Plivo", "api.plivo.com", "numbers"),
    ...plivoAccount("MAOWNED123"),
    headers: { accept: "application/json" },
    reply: {
      meta: {
        limit: 20,
        offset: 0,
        total_count: 100,
        next: "https://untrusted.example/next",
        previous: null,
      },
      objects: [
        {
          number: "18135401302",
          alias: null,
          application: "private-application",
          monthly_rental_rate: "private-cost",
        },
        {
          number: "+442012345678",
          alias: "<img src=x onerror=alert(1)>",
          sub_account: "private-account",
        },
      ],
    },
    action: "List rented phone numbers",
    resultLabel: "Showing 2 rented phone numbers from first page",
  },
];

export const plivoSubaccount = {
  ...plivoContracts[0],
  ...plivoAccount("SAOWNED456"),
};

export function invalidNumbers(alias: string) {
  return {
    meta: { limit: 20, offset: 0, total_count: 1, next: null, previous: null },
    objects: [{ number: "18135401302", alias }],
  };
}
