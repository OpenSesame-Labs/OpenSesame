/** Finite documented payment inventory replies; only synthetic test values. */

/** Documented read-only first-page cards; synthetic values are not live accounts. */
const PRIVACY_PROBE_REPLY = {
  data: [
    {
      token: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
      state: "OPEN",
      type: "UNLOCKED",
    },
  ],
  page: 1,
  total_entries: 1,
  total_pages: 1,
};
const PRIVACY_READ = {
  id: "provider.cards.read",
  label: "List cards",
  method: "GET",
  url: "https://sandbox.privacy.com/v1/cards?page=1&page_size=20",
  headers: {},
  absentHeaders: ["api-version", "lithic-version", "privacy-version"],
  reply: PRIVACY_PROBE_REPLY,
  result: {
    label: "Showing 1 cards from first page",
    items: [
      {
        id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
        label: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1 — OPEN (UNLOCKED)",
      },
    ],
  },
  excludedText: [],
};

/** Documented non-PCI first-page cards; synthetic values are not live accounts. */
const LITHIC_PROBE_REPLY = {
  data: [
    {
      token: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
      state: "OPEN",
      type: "VIRTUAL",
    },
  ],
  has_more: false,
};
const LITHIC_READ = {
  id: "provider.cards.read",
  label: "List cards",
  method: "GET",
  url: "https://sandbox.lithic.com/v1/cards?page_size=20",
  headers: { "api-version": "2026-07-01" },
  absentHeaders: ["lithic-version"],
  reply: LITHIC_PROBE_REPLY,
  result: {
    label: "Showing 1 cards from first page",
    items: [
      {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
        label: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1 — OPEN (VIRTUAL)",
      },
    ],
  },
  excludedText: [],
};

const PAYMENT_PROBE_REPLIES = {
  agentcard: {
    object: "api_v2",
    organization_id: "owned-organization",
    test_mode: true,
  },
  marqeta: {
    count: 1,
    start_index: 0,
    end_index: 0,
    is_more: false,
    data: [{ token: "owned-user", active: true }],
  },
  lithic: LITHIC_PROBE_REPLY,
  privacy: PRIVACY_PROBE_REPLY,
  razorpay: {
    entity: "collection",
    count: 1,
    items: [
      {
        entity: "payment",
        id: "pay_contract",
        status: "captured",
        currency: "INR",
        amount: 1500,
      },
    ],
  },
  "stripe-issuing": {
    object: "list",
    url: "/v1/issuing/cards",
    has_more: false,
    data: [
      {
        object: "issuing.card",
        id: "ic_contract",
        status: "active",
        type: "virtual",
        currency: "usd",
      },
    ],
  },
  "stripe-vault": {
    object: "list",
    url: "/v1/payment_methods",
    has_more: false,
    data: [
      {
        object: "payment_method",
        id: "pm_contract",
        type: "card",
        livemode: false,
        customer: "cus_contract",
        card: { brand: "visa" },
      },
    ],
  },
  stripe: {
    object: "balance",
    livemode: false,
    available: [{ amount: 1500, currency: "usd" }],
    pending: [{ amount: -7, currency: "jpy" }],
  },
};
const PAYMENT_READS = {
  agentcard: {
    id: "provider.organization.read",
    label: "Read platform organization",
    method: "GET",
    url: "https://api.agentcard.sh/api/v2",
    headers: {},
    absentHeaders: ["x-user-token", "x-api-version"],
    reply: PAYMENT_PROBE_REPLIES.agentcard,
    result: {
      label: "Agentcard platform organization (test mode)",
      items: [
        { id: "owned-organization", label: "owned-organization — test mode" },
      ],
    },
    excludedText: [],
  },
  marqeta: {
    id: "provider.users.read",
    label: "List users",
    method: "GET",
    url: "https://sandbox-api.marqeta.com/v3/users?count=10&start_index=0&fields=token%2Cactive",
    headers: {},
    absentHeaders: ["api-version", "x-marqeta-account"],
    reply: PAYMENT_PROBE_REPLIES.marqeta,
    result: {
      label: "Showing 1 users from first page",
      items: [{ id: "owned-user", label: "owned-user — active" }],
    },
    excludedText: [],
  },
  lithic: LITHIC_READ,
  privacy: PRIVACY_READ,
  razorpay: {
    id: "provider.payments.read",
    label: "List payments",
    method: "GET",
    url: "https://api.razorpay.com/v1/payments?count=20&skip=0",
    headers: {},
    absentHeaders: ["x-razorpay-account"],
    reply: PAYMENT_PROBE_REPLIES.razorpay,
    result: {
      label: "Showing 1 payments from first page; amounts in minor units",
      items: [
        {
          id: "pay_contract",
          label: "pay_contract — captured (INR 1500 minor units)",
        },
      ],
    },
    excludedText: [],
  },
  "stripe-issuing": {
    id: "provider.issuing-cards.read",
    label: "List Issuing cards",
    method: "GET",
    url: "https://api.stripe.com/v1/issuing/cards?limit=20",
    headers: { "Stripe-Version": "2026-09-30.endive" },
    absentHeaders: ["stripe-account"],
    reply: PAYMENT_PROBE_REPLIES["stripe-issuing"],
    result: {
      label: "Showing 1 Issuing cards",
      items: [{ id: "ic_contract", label: "ic_contract — active (virtual)" }],
    },
    excludedText: [],
  },
  "stripe-vault": {
    id: "provider.cards.read",
    label: "List cards",
    method: "GET",
    url: "https://api.stripe.com/v1/payment_methods?type=card&limit=20",
    headers: { "Stripe-Version": "2026-09-30.endive" },
    absentHeaders: ["stripe-account"],
    reply: PAYMENT_PROBE_REPLIES["stripe-vault"],
    result: {
      label: "Showing 1 cards",
      items: [
        { id: "pm_contract", label: "pm_contract — visa, saved (sandbox)" },
      ],
    },
    excludedText: [],
  },
  stripe: {
    id: "provider.balance.read",
    label: "Read account balance",
    method: "GET",
    url: "https://api.stripe.com/v1/balance",
    headers: { "Stripe-Version": "2026-09-30.endive" },
    absentHeaders: ["stripe-account"],
    reply: PAYMENT_PROBE_REPLIES.stripe,
    result: {
      label: "Stripe balance (sandbox); amounts in minor units",
      items: [
        { id: "available:usd", label: "Available USD: 1500 minor units" },
        { id: "pending:jpy", label: "Pending JPY: -7 minor units" },
      ],
    },
    excludedText: [],
  },
};
export function paymentProbeReply(providerId) {
  return Object.hasOwn(PAYMENT_PROBE_REPLIES, providerId)
    ? structuredClone(PAYMENT_PROBE_REPLIES[providerId])
    : null;
}
export function paymentReadFixture(providerId, url, parameters) {
  if (!Object.hasOwn(PAYMENT_READS, providerId)) return null;
  const read = structuredClone(PAYMENT_READS[providerId]);
  if (["lithic", "privacy", "marqeta"].includes(providerId))
    read.url = url.replace("{program_host}", parameters.program_host ?? "");
  return read;
}
