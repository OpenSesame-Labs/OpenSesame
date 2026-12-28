import type { BoundaryValue } from "@opensesame/os-domain";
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
  malformed: BoundaryValue;
  forbidden: string[];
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
    malformed: { ...users, data: [{ ...user, active: "yes" }] },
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

export const inventories = [marqeta()];
