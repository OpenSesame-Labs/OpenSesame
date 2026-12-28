/** @vitest-environment jsdom */
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { collectionContract } from "./native-collection.test-support.js";
import { installConnectorIntegration } from "./native-connector-integration.test-support.js";

installConnectorIntegration();

function postmarkCollection() {
  const apiKey = "pm_private:resource~key";
  const first = {
    MessageID: "0ac29aee-e1cd-480d-b08d-4f48548ff48d",
    MessageStream: "outbound",
    Subject: "<img src=x onerror=alert(1)>",
    Status: "Sent",
    Metadata: { ignoredSecret: apiKey },
  };
  const second = {
    MessageID: "e30970cd-3901-4cc4-8b52-9e7dd57ce350",
    MessageStream: "outbound",
    Subject: "Followup",
    Status: "Queued",
  };
  const body = { TotalCount: 194, Messages: [first, second] };
  const draft = {
    providerId: "postmark",
    displayName: "Outbound mail",
    parameters: {},
    credentials: { api_key: apiKey },
  };
  const invalid = [
    { TotalCount: 1, Messages: [{ ...first, MessageID: 1 }] },
    { TotalCount: 0, Messages: [first] },
    { TotalCount: 2, Messages: [first, first] },
    { TotalCount: 1, Messages: [{ ...first, Subject: "bad\nlabel" }] },
    { TotalCount: 1, Messages: [{ ...first, Subject: "x".repeat(4097) }] },
    { TotalCount: 21, Messages: Array.from({ length: 21 }, () => first) },
    { TotalCount: 1, Messages: [{ ...first, MessageStream: "another" }] },
    { TotalCount: 1, Messages: [{ ...first, Status: "unknown" }] },
    { TotalCount: 1, Messages: [first], ErrorCode: 300, Message: apiKey },
    { TotalCount: 1, Messages: [{ ...first, Subject: apiKey }] },
    {
      TotalCount: 1,
      Messages: [{ ...first, Subject: encodeURIComponent(apiKey) }],
    },
  ];
  collectionContract({
    provider: "Postmark",
    draft,
    resource: "messages",
    origin: "https://api.postmarkapp.com",
    headers: {
      "x-postmark-server-token": apiKey,
      accept: "application/json",
      authorization: undefined,
    },
    verify: {
      path: "/server",
      reply: { ID: 1, Name: "Owned Postmark server" },
    },
    path: "/messages/outbound?count=20&offset=0&messagestream=outbound",
    body,
    streamStart: '{"TotalCount":1,"Messages":[',
    streamField: "MessageID",

    action: "List outbound messages",
    label: "Showing 2 of 194 messages in outbound stream",
    rows: ["<img src=x onerror=alert(1)> — Sent", "Followup — Queued"],
    empty: {
      reply: { TotalCount: 0, Messages: [] },
      label: "Showing 0 of 0 messages in outbound stream",
    },

    invalid,
  });
}
postmarkCollection();

function agentmailCollection() {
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
        {
          inbox_id: "a",
          email: "a@agentmail.to",
          display_name: "x".repeat(513),
        },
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
      inboxes: [
        { inbox_id: "a", email: "a@agentmail.to", display_name: apiKey },
      ],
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
}
agentmailCollection();
