import type { BoundaryObject, BoundaryValue } from "@opensesame/os-domain";
import type { stripeOracle } from "./native-stripe.test-support.js";

type Data = Record<string, string>;
export type Scenario = {
  name: string;
  parameters: Data;
  field: string;
  tls: NonNullable<Parameters<typeof stripeOracle>[1]>;
  privateReply: BoundaryValue;
  region: string;
  label: string;
};
export type Inventory = {
  providerId: string;
  name: string;
  displayName: string;
  path: string;
  credentials: Data;
  secrets: string[];
  action: string;
  operation: string;
  id: string;
  regionPattern: RegExp;
  scenarios: [Scenario, Scenario];
  malformed: BoundaryObject[];
  forbidden: string[];
  forbiddenParameters?: Data;
  inputs: Data;
  pages: {
    reply: BoundaryValue;
    label: string;
    items: { id: string; label: string }[];
  }[];
};

const next_page = "https://other.test/private";
const url = "https://other.test";

function marqeta(): Inventory {
  const api_key = "marqeta-owned-application";
  const admin_access_token = "marqeta-owned:separate~admin";
  const encoded = btoa(`${api_key}:${admin_access_token}`);
  const id = "owned-user";
  const label = "owned-user — active";
  const user = { token: id, active: true };
  const users = {
    count: 1,
    start_index: 0,
    end_index: 0,
    is_more: false,
    data: [user],
  };
  const program_host = "program-api.example.test";
  const scenario = (program: boolean): Scenario => {
    const name = program ? "program" : "sandbox";
    return {
      name,
      parameters: program
        ? { credential_variant: name, program_host }
        : { credential_variant: name },
      field: program ? "Marqeta Program API" : "Marqeta Public sandbox",
      tls: {
        origin: program
          ? `https://${program_host}`
          : "https://sandbox-api.marqeta.com",
        authorization: `Basic ${encoded}`,
        headers: {},
        absentHeaders: ["api-version", "x-marqeta-account"],
        reply: users,
      },
      privateReply: {
        ...users,
        data: [
          {
            ...user,
            first_name: "private-name",
            address1: "private-address",
            birth_date: "private-birth-date",
            identifications: [{ value: "private-id" }],
            balances: "private-balances",
          },
        ],
      },
      region: "Showing 1 users from first page",
      label,
    };
  };
  return {
    providerId: "marqeta",
    name: "Marqeta",
    displayName: "Read-only user inventory",
    path: "/v3/users?count=10&start_index=0&fields=token%2Cactive",
    credentials: { api_key, admin_access_token },
    secrets: [
      api_key,
      admin_access_token,
      encoded,
      "private-name",
      "private-address",
      "private-birth-date",
      "private-id",
      "private-balances",
    ],
    action: "List users",
    operation: "provider.users.read",
    id,
    regionPattern: /users from first page/,
    scenarios: [scenario(false), scenario(true)],
    malformed: [{ ...users, data: [{ ...user, active: "yes" }] }],
    forbidden: [
      "provider.users.create",
      "provider.users.details",
      "provider.payments.read",
    ],
    inputs: {
      url,
      count: "100",
      start_index: "10",
      fields: "token,email",
      user_token: "other-user",
    },
    pages: [
      { reply: {}, label: "Showing 0 users from first page", items: [] },
      {
        reply: { data: [] },
        label: "Showing 0 users from first page",
        items: [],
      },
      {
        reply: { ...users, is_more: true, next_page },
        label: "Showing 1 users from first page; more available",
        items: [{ id, label }],
      },
    ],
  };
}

function cards(providerId: "privacy" | "lithic"): Inventory {
  const privacy = providerId === "privacy";
  const name = privacy ? "Privacy.com" : "Lithic";
  const api_key = `${providerId}-owned:read-only~key`;
  const id = privacy
    ? "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1"
    : "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
  const type = privacy ? "UNLOCKED" : "VIRTUAL";
  const card = { token: id, state: "OPEN", type };
  const label = `${id} — OPEN (${card.type})`;
  const reply = privacy
    ? { data: [card], page: 1, total_entries: 1, total_pages: 1 }
    : { data: [card], has_more: false };
  const details = privacy
    ? {
        funding: { token: "private-account" },
        spend_limit: 9999,
        last_four: "1234",
      }
    : { account_token: "private-account" };
  const absentHeaders = ["lithic-version", "stripe-version"];
  const scenario = (sandbox: boolean): Scenario => {
    const mode = sandbox ? "sandbox" : "production";
    return {
      name: mode,
      parameters: { credential_variant: mode },
      field: `${name} ${sandbox ? "Sandbox" : "Production"}`,
      tls: {
        origin: `https://${sandbox ? "sandbox" : "api"}.${providerId}.com`,
        authorization: privacy ? `api-key ${api_key}` : api_key,
        headers: privacy ? {} : { "api-version": "2026-07-01" },
        absentHeaders: privacy
          ? ["api-version", "privacy-version", ...absentHeaders]
          : absentHeaders,
        reply,
      },
      privateReply: {
        ...reply,
        data: [
          {
            ...card,
            pan: "private-pan",
            cvv: "private-cvv",
            memo: "private-memo",
            ...details,
          },
        ],
      },
      region: "Showing 1 cards from first page",
      label,
    };
  };
  return {
    providerId,
    name,
    displayName: "Read-only card inventory",
    path: privacy ? "/v1/cards?page=1&page_size=20" : "/v1/cards?page_size=20",
    credentials: { api_key },
    secrets: [
      api_key,
      "private-pan",
      "private-cvv",
      "private-memo",
      "private-account",
    ],
    action: "List cards",
    operation: "provider.cards.read",
    id,
    regionPattern: /cards from first page/,
    scenarios: [scenario(true), scenario(false)],
    malformed: [{ ...reply, data: [{ ...card, token: api_key }] }],
    forbidden: [
      "provider.cards.create",
      "provider.cards.details",
      "provider.payments.read",
    ],
    inputs: {
      url,
      page_size: "100",
      starting_after: id,
      expand: "pan",
      card_token: id,
    },
    pages: [
      privacy
        ? {
            reply: { ...reply, total_entries: 21, total_pages: 2, next_page },
            label: "Showing 1 cards from first page; more available",
            items: [{ id, label }],
          }
        : {
            reply: { data: [], has_more: true, next_page },
            label: "Showing 0 cards from first page; more available",
            items: [],
          },
    ],
  };
}

function agentcard(): Inventory {
  const api_key = "agentcard-owned:platform~token";
  const id = "owned-organization";
  const scenario = (test_mode: boolean): Scenario => {
    const mode = test_mode ? "test mode" : "production";
    const reply = { object: "api_v2", organization_id: id, test_mode };
    return {
      name: mode,
      parameters: {},
      field: "Agentcard API key",
      tls: {
        origin: "https://api.agentcard.sh",
        authorization: `Bearer ${api_key}`,
        headers: {},
        absentHeaders: ["x-user-token", "x-api-version", "cookie"],
        reply,
      },
      privateReply: {
        ...reply,
        access_token: "private-access",
        credentials: { number: "private-pan", cvc: "private-cvc" },
        member_token: "private-member",
      },
      region: `Agentcard platform organization (${mode})`,
      label: `${id} — ${mode}`,
    };
  };
  return {
    providerId: "agentcard",
    name: "Agentcard",
    displayName: "Platform organization",
    path: "/api/v2",
    credentials: { api_key },
    secrets: [
      api_key,
      "private-access",
      "private-pan",
      "private-cvc",
      "private-member",
    ],
    action: "Read platform organization",
    operation: "provider.organization.read",
    id,
    regionPattern: /Agentcard platform organization/,
    scenarios: [scenario(true), scenario(false)],
    malformed: [
      { object: "api_v2", organization_id: api_key, test_mode: true },
      { object: "card", credentials: { number: "private-pan" } },
      { object: "api_v2", org_id: "wrong", test_mode: true },
      { object: "api_v2", organization_id: id, test_mode: "true" },
    ],
    forbidden: [
      "provider.cards.read",
      "provider.cards.create",
      "provider.tokens.create",
      "provider.organization.write",
    ],
    inputs: {
      url,
      user_id: "member",
      member_token: "private-member",
      test_mode: "false",
    },
    forbiddenParameters: {
      user_id: "member",
      host: "other.test",
      test_mode: "false",
    },
    pages: [],
  };
}

export const inventories = [
  marqeta(),
  cards("lithic"),
  cards("privacy"),
  agentcard(),
];
