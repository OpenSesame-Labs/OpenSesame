/** Only closed provider-specific read contracts can admit a payment connector. */
export const READONLY_PAYMENT_IDS = new Set([
  "agentcard",
  "stripe",
  "stripe-issuing",
  "stripe-vault",
  "razorpay",
  "lithic",
  "privacy",
  "marqeta",
]);

const STRIPE_READ_URLS = new Map([
  ["stripe", "https://api.stripe.com/v1/balance"],
  ["stripe-issuing", "https://api.stripe.com/v1/issuing/cards?limit=20"],
  [
    "stripe-vault",
    "https://api.stripe.com/v1/payment_methods?type=card&limit=1",
  ],
]);

function stripeReadContract(id, apiKey) {
  const url = STRIPE_READ_URLS.get(id);
  return (
    url !== undefined &&
    apiKey?.verify?.method === "GET" &&
    apiKey.verify.url === url &&
    (id === "stripe" ||
      apiKey.verify.headers?.["Stripe-Version"] === "2026-09-30.endive") &&
    apiKey.auth?.kind === "header" &&
    apiKey.auth.header === "Authorization" &&
    apiKey.auth.scheme === "Bearer"
  );
}

// These issuers share the two environments and the same bounded card read.
// Keep their different schemes, first-page selectors and version policy explicit.
const CARD_READS = {
  lithic: {
    domain: "lithic.com",
    scheme: null,
    query: "page_size=20",
    version: "2026-07-01",
  },
  privacy: {
    domain: "privacy.com",
    scheme: "api-key",
    query: "page=1&page_size=20",
    version: null,
  },
};

function cardHeaders(headers, version) {
  const count = Object.keys(headers).length;
  return version === null
    ? count === 0
    : count === 1 && headers["api-version"] === version;
}

function cardProfile(profile, base, policy) {
  const verify = profile.verify;
  return (
    profile.auth?.kind === "header" &&
    profile.auth.header === "Authorization" &&
    profile.auth.scheme === policy.scheme &&
    profile.auth.valueTemplate === null &&
    profile.templateParams.length === 0 &&
    profile.additionalCredentials.length === 0 &&
    verify?.method === "GET" &&
    verify.url === `${base}/cards?${policy.query}` &&
    verify.body === null &&
    verify.auth === null &&
    verify.accountField === null &&
    cardHeaders(verify.headers, policy.version)
  );
}

function cardReadContract(apiKey, policy) {
  const sandbox = `https://sandbox.${policy.domain}/v1`;
  const production = `https://api.${policy.domain}/v1`;
  return Boolean(
    apiKey &&
      cardProfile(apiKey, sandbox, policy) &&
      apiKey.serviceUrls.length === 2 &&
      apiKey.serviceUrls[0] === sandbox &&
      apiKey.serviceUrls[1] === production &&
      apiKey.credentialVariants.length === 2 &&
      apiKey.credentialVariants[0].id === "sandbox" &&
      cardProfile(apiKey.credentialVariants[0], sandbox, policy) &&
      apiKey.credentialVariants[1].id === "production" &&
      cardProfile(apiKey.credentialVariants[1], production, policy),
  );
}

/** Platform authority is separate from member-card credentials and payment operations. */
function agentcardRequestMatches(verify) {
  return (
    verify?.method === "GET" &&
    verify.url === "https://api.agentcard.sh/api/v2" &&
    verify.accountField === "organization_id" &&
    verify.body === null &&
    verify.auth === null &&
    Object.keys(verify.headers).length === 0
  );
}
function agentcardReadContract(apiKey) {
  return Boolean(
    apiKey &&
      apiKey.auth?.kind === "header" &&
      apiKey.auth.header === "Authorization" &&
      apiKey.auth.scheme === "Bearer" &&
      apiKey.auth.valueTemplate === null &&
      apiKey.templateParams.length === 0 &&
      apiKey.additionalCredentials.length === 0 &&
      apiKey.credentialVariants.length === 0 &&
      apiKey.serviceUrls.length === 1 &&
      apiKey.serviceUrls[0] === "https://api.agentcard.sh" &&
      agentcardRequestMatches(apiKey.verify),
  );
}

/** Both Basic-auth providers require a private second credential. */
function basicPair(profile, password) {
  const slot = profile.additionalCredentials[0];
  return (
    profile.auth?.kind === "basic" &&
    profile.auth.username === "{key}" &&
    profile.auth.password === `{${password}}` &&
    profile.additionalCredentials.length === 1 &&
    slot.name === password &&
    slot.required &&
    slot.secret
  );
}

function programField(profile, program) {
  const field = profile.templateParams[0];
  return (
    profile.templateParams.length === (program ? 1 : 0) &&
    (!program ||
      (field.name === "program_host" &&
        field.required &&
        !field.secret &&
        !field.choices))
  );
}

function marqetaProfile(profile, host, program) {
  const verify = profile.verify;
  return (
    basicPair(profile, "admin_access_token") &&
    programField(profile, program) &&
    verify?.method === "GET" &&
    verify.url ===
      `https://${host}/v3/users?count=10&start_index=0&fields=token%2Cactive` &&
    verify.body === null &&
    verify.auth === null &&
    verify.accountField === null &&
    Object.keys(verify.headers).length === 0
  );
}
function marqetaReadContract(apiKey) {
  return Boolean(
    apiKey &&
      marqetaProfile(apiKey, "sandbox-api.marqeta.com", false) &&
      apiKey.serviceUrls.length === 2 &&
      apiKey.serviceUrls[0] === "https://sandbox-api.marqeta.com/v3" &&
      apiKey.serviceUrls[1] === "https://{program_host}/v3" &&
      apiKey.credentialVariants.length === 2 &&
      apiKey.credentialVariants[0].id === "sandbox" &&
      marqetaProfile(
        apiKey.credentialVariants[0],
        "sandbox-api.marqeta.com",
        false,
      ) &&
      apiKey.credentialVariants[1].id === "program" &&
      marqetaProfile(apiKey.credentialVariants[1], "{program_host}", true),
  );
}

/** Admit only the native, bounded Basic-auth payment inventory contract. */
function razorpayReadContract(apiKey) {
  return (
    apiKey?.verify?.method === "GET" &&
    apiKey.verify.url ===
      "https://api.razorpay.com/v1/payments?count=20&skip=0" &&
    apiKey.verify.body === null &&
    Object.keys(apiKey.verify.headers).length === 0 &&
    apiKey.verify.auth === null &&
    apiKey.serviceUrls.length === 1 &&
    apiKey.serviceUrls[0] === "https://api.razorpay.com" &&
    apiKey.templateParams.length === 0 &&
    apiKey.credentialVariants.length === 0 &&
    basicPair(apiKey, "key_secret")
  );
}

export function readonlyPaymentContract(id, apiKey) {
  return (
    (id === "agentcard" && agentcardReadContract(apiKey)) ||
    stripeReadContract(id, apiKey) ||
    (id === "razorpay" && razorpayReadContract(apiKey)) ||
    (id === "lithic" && cardReadContract(apiKey, CARD_READS.lithic)) ||
    (id === "privacy" && cardReadContract(apiKey, CARD_READS.privacy)) ||
    (id === "marqeta" && marqetaReadContract(apiKey))
  );
}
