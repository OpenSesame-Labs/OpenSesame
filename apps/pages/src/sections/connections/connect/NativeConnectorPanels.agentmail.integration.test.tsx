/** @vitest-environment jsdom */
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { collectionContract } from "./native-collection.test-support.js";
import { installConnectorIntegration } from "./native-connector-integration.test-support.js";

installConnectorIntegration();

const apiKey = "am_private:resource~key";
const body = {
  count: 2,
  inboxes: [
    {
      inbox_id: "inbox-1",
      email: "ops@agentmail.to",
      display_name: "<img src=x onerror=alert(1)>",
      metadata: { ignoredSecret: apiKey },
    },
    { inbox_id: "inbox-2", email: "support@agentmail.to" },
  ],
};
const draft = {
  providerId: "agentmail",
  displayName: "Mailbox",
  parameters: {},
  credentials: { api_key: apiKey },
};
const invalid = [
  { count: 1, inboxes: [{ inbox_id: 1, email: "a@agentmail.to" }] },
  { count: 1, inboxes: [{ inbox_id: "a", email: null }] },
  { count: 2, inboxes: [{ inbox_id: "a", email: "a@agentmail.to" }] },
  {
    count: 2,
    inboxes: [
      { inbox_id: "a", email: "a@agentmail.to" },
      { inbox_id: "a", email: "b@agentmail.to" },
    ],
  },
  {
    count: 1,
    inboxes: [
      { inbox_id: "a", email: "a@agentmail.to", display_name: "bad\nlabel" },
    ],
  },
  {
    count: 1,
    inboxes: [
      { inbox_id: "a", email: "a@agentmail.to", display_name: "x".repeat(513) },
    ],
  },
  {
    count: 21,
    inboxes: Array.from({ length: 21 }, (_, index) => ({
      inbox_id: String(index),
      email: "a@agentmail.to",
    })),
  },
  {
    count: 1,
    inboxes: [{ inbox_id: "a", email: "a@agentmail.to" }],
    error: apiKey,
  },
  {
    count: 1,
    inboxes: [{ inbox_id: "a", email: "a@agentmail.to", display_name: apiKey }],
  },
  {
    count: 1,
    inboxes: [
      {
        inbox_id: "a",
        email: "a@agentmail.to",
        display_name: encodeURIComponent(apiKey),
      },
    ],
  },
];
collectionContract({
  provider: "AgentMail",
  draft,
  resource: "inboxes",
  origin: "https://api.agentmail.to",
  headers: { authorization: `Bearer ${apiKey}` },
  verify: { path: "/v0/inboxes", reply: body },
  path: "/v0/inboxes?limit=20",
  body,
  streamStart: '{"count":1,"inboxes":[',
  streamField: "inbox_id",
  prepare: async () => {
    await userEvent.click(screen.getByRole("radio", { name: "API Key" }));
  },
  action: "List inboxes",
  label: "2 inboxes",
  rows: ["<img src=x onerror=alert(1)>", "support@agentmail.to"],
  empty: { reply: { count: 0, inboxes: [] }, label: "0 inboxes" },

  invalid,
});
