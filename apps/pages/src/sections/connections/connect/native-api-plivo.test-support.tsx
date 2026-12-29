import {
  type PrimaryContract,
  primaryKey,
} from "./native-api-primary.test-support.js";
export const plivoContracts: PrimaryContract[] = [
  {
    id: "plivo",
    name: "Plivo",
    origin: "https://api.plivo.com",
    authorization: `Basic ${btoa(`MAOWNED123:${primaryKey}`)}`,
    headers: { accept: "application/json" },
    parameters: { auth_id: "MAOWNED123" },
    verifyPath: "/v1/Account/MAOWNED123/",
    verifyReply: { auth_id: "MAOWNED123" },
    readPath: "/v1/Account/MAOWNED123/Number/?limit=20&offset=0",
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
    operation: "provider.numbers.read",
    resultLabel: "Showing 2 rented phone numbers from first page",
  },
];

export const plivoSubaccount = {
  ...plivoContracts[0],
  parameters: { auth_id: "SAOWNED456" },
  authorization: `Basic ${btoa(`SAOWNED456:${primaryKey}`)}`,
  verifyPath: "/v1/Account/SAOWNED456/",
  verifyReply: { auth_id: "SAOWNED456" },
  readPath: "/v1/Account/SAOWNED456/Number/?limit=20&offset=0",
};

export function invalidNumbers(alias: string) {
  return {
    meta: { limit: 20, offset: 0, total_count: 1, next: null, previous: null },
    objects: [{ number: "18135401302", alias }],
  };
}
