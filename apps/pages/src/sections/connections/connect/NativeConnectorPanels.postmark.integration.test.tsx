/** @vitest-environment jsdom */
import { collectionContract } from "./native-collection.test-support.js";
import { installConnectorIntegration } from "./native-connector-integration.test-support.js";

installConnectorIntegration();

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
  verify: { path: "/server", reply: { ID: 1, Name: "Owned Postmark server" } },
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
