/**
 * Optional import() leaves the capability partition carves out of Rollup's own
 * chunking, one chunk each (`capability-compose-plugin.mjs`).
 */

const toPosix = (path) => path.replace(/\\/g, "/");

/** Shared loader glue has no feature imports and must not pull another SDK. */
export function commonJsRuntimeChunk(id) {
  return [
    "\0commonjsHelpers.js",
    "\0commonjs-dynamic-modules",
    "__vite-browser-external",
    "\0__vite-browser-external?commonjs-proxy",
  ].includes(id)
    ? "commonjs-runtime"
    : undefined;
}

/** Package-private CommonJS state must initialize with the NATS implementation. */
export function natsCommonJsSource(id) {
  if (!id.startsWith("\0")) {
    const source = toPosix(id);
    if (source.includes("?")) return null;
    return /\/node_modules\/(?:@nats-io\/|tweetnacl\/)/.test(source)
      ? source
      : null;
  }
  const source = toPosix(id.slice(1)).replace(
    /\?commonjs-(?:exports|module|es-import|proxy)$/,
    "",
  );
  if (source.includes("?") || source === toPosix(id.slice(1))) return null;
  return /\/node_modules\/(?:@nats-io\/|tweetnacl\/)/.test(source)
    ? source
    : null;
}

const ONEPASSWORD_SOURCE =
  /\/packages\/app-core\/src\/lib\/secret-backends\/onepassword-(?:sdk(?:-[a-z0-9-]+|\.worker)?|worker-[a-z0-9-]+)\.[jt]s$/;

/** Native SDK implementation only; Connect and common configuration keep their ordinary leaf. */
export function secretBackendSdkChunk(id, entry) {
  if (
    entry.classification !== "optional" ||
    entry.capability !== "connectors.external" ||
    id.includes("\0") ||
    id.startsWith("virtual:")
  )
    return undefined;
  const path = toPosix(id).split(/[?#]/, 1)[0];
  return ONEPASSWORD_SOURCE.test(path)
    ? "secret-backend-onepassword-sdk"
    : undefined;
}

/**
 * Optional import() leaves, one chunk each. Rollup otherwise fused the
 * agent SDKs, so loading one evaluated the others. A row applies only
 * when classification matches that capability.
 */
const LAZY_LEAVES = [
  // Certificate issuance stays with its owner when shared RSA container
  // encoding reshapes the surrounding pure chunks.
  [
    "/packages/app-core/src/lib/x509/",
    "vault.certificate-records",
    "cap-vault.certificate-records",
  ],
  [
    "/packages/app-core/src/lib/certs-issue.ts",
    "vault.certificate-records",
    "cap-vault.certificate-records",
  ],
  [
    "/packages/app-core/src/lib/secret-backends/",
    "connectors.external",
    "secret-backends",
  ],
  // The browser Credential Management adapter belongs to the same backend
  // boundary. Otherwise the minimum chunk floor can merge it with NATS crypto.
  [
    "/packages/app-core/src/browser/secret-backend-credentials.ts",
    "connectors.external",
    "secret-backends",
  ],
  [
    "/node_modules/@1password/save-button/",
    "connectors.external",
    "vendor-1password-save",
  ],
  [
    "/src/sections/access/HostedRequestsPanel",
    "access.authority",
    "access-hosted-requests",
  ],
  [
    "/src/modules/access.authority/AccessRailTree",
    "access.authority",
    "access-authority-rail",
  ],
  // Mailbox protocol/data leaves are optional password-reset code. Keep
  // their shared helpers with that capability when pure chunks coalesce.
  [
    "/packages/app-core/src/lib/password-reset/",
    "ai.password-reset",
    "cap-ai.password-reset",
  ],
  ["/src/tutorial/agents/prompt-api/", "support.local-ai", "agent-prompt-api"],
  ["/src/tutorial/agents/ag-ui/", "support.remote-ai", "agent-ag-ui"],
  ["/src/tutorial/agents/provider/", "support.remote-ai", "agent-provider"],
  ["/packages/webmcp/src/", "agents.webmcp", "webmcp-sdk"],
  // The SDKs behind the agents, which Rollup fused the same way.
  // The named SDK facade is pure: keep its owned zero-byte module in a lazy entry
  // instead of allowing the minimum chunk floor to merge it into another owner.
  [
    "/packages/app-core/src/lib/command-bar/interpret-generate-object.ts",
    "support.local-ai",
    "local-ai-sdk-entry",
  ],
  ["/node_modules/ai/", "support.local-ai", "vendor-ai-sdk"],
  ["/node_modules/@ai-sdk/", "support.local-ai", "vendor-ai-sdk"],
  ["/node_modules/@ag-ui/client/", "support.remote-ai", "vendor-ag-ui"],
  // MSAL, reached only through lib/ambient-auth/entra.ts's import(): Rollup
  // otherwise fused a small Access chunk into it, so one chunk named two
  // capabilities.
  ["/node_modules/@azure/msal-", "identity.ambient-sso", "vendor-msal"],
  // Live sessions' carriers (ADR 0150 §6): each client loads only when a
  // session names its kind, never when the capability activates.
  ["/src/modules/sharing.live/carriers/mqtt", "sharing.live", "live-mqtt"],
  [
    "/src/modules/sharing.live/carriers/mqtt-websocket",
    "sharing.live",
    "live-mqtt",
  ],
  ["/src/modules/sharing.live/carriers/nats", "sharing.live", "live-nats"],
  ["/node_modules/@nats-io/", "sharing.live", "live-nats"],
  // NKeys' CommonJS signer has the same owner as its NATS caller. Leave
  // virtual wrappers alone; the actual implementation must not coalesce
  // into a connector's otherwise shared dependency chunk.
  ["/node_modules/tweetnacl/", "sharing.live", "live-nats"],
  // A session's minted NATS credential (ADR 0167), reached only through
  // transport.ts's import() when a profile mints: it loads with the client.
  [
    "/packages/app-core/src/lib/live/nats-credentials",
    "sharing.live",
    "live-nats",
  ],
  ["/packages/app-core/src/lib/live/nats-jwt", "sharing.live", "live-nats"],
  [
    "/packages/app-core/src/lib/vault/environments",
    "vault.environments",
    "cap-vault.environments",
  ],
  [
    "/packages/app-core/src/lib/vault/security-checks",
    "vault.security-checks",
    "vault-security-checks-panel",
  ],
  [
    "/src/modules/vault.security-checks/SecurityChecksPanel",
    "vault.security-checks",
    "vault-security-checks-panel",
  ],
  // On-device OCR. The runtime module stays in the capability chunk; these
  // leaves load only when something imports the OCR entry.
  [
    "/src/modules/vault.scan-fill/ocr-runtime",
    "vault.scan-fill",
    "scan-fill-ocr",
  ],
  [
    "/packages/app-core/src/lib/vault/scan-fill/",
    "vault.scan-fill",
    "scan-fill-ocr",
  ],
  ["/node_modules/zxing-wasm", "vault.scan-fill", "scan-fill-ocr"],
  // `includes` is first-match. `tesseract.js` is a prefix of `tesseract.js-core`,
  // so the longer package paths have to win before the generic package.
  ["/node_modules/tesseract.js-core", "vault.scan-fill", "scan-fill-ocr"],
  ["/node_modules/@tesseract.js-data", "vault.scan-fill", "scan-fill-ocr"],
  ["/node_modules/tesseract.js/", "vault.scan-fill", "scan-fill-ocr"],
  // regenerator-runtime is a shared polyfill, same as idb-keyval, is-url,
  // zlibjs, wasm-feature-detect, bmp-js, and opencollective-postinstall.
  // Those packages are not scan-fill graph modules.
  ["/src/modules/sharing.live/carriers/nostr", "sharing.live", "live-nostr"],
  ["/node_modules/nostr-tools/", "sharing.live", "live-nostr"],
  // Plugin pairing is reached by the tailnet sync and device-management
  // runtimes. Its pure shared leaf can fold into the entry at the 12 KB
  // merge floor when record navigation changes the surrounding chunks.
  // Keep the optional pairing parser/store off the bootstrap (ADR 0130 §4).
  [
    "/packages/app-core/src/lib/tailnet-sync/plugin-pairing.ts",
    "networking.tailnet",
    "tailnet-plugin-pairing",
  ],
  // The relay's HTTP client (ADR 0181) is a small pure leaf reached only by
  // the org-vault directory panels. Its explicit capability chunk keeps it
  // dynamic instead of letting automatic chunking make it an entry dependency
  // (ADR 0130 §4).
  [
    "/packages/app-core/src/lib/vault-relay/client",
    "sharing.relay",
    "cap-sharing.relay",
  ],
  // Document enrolment (`push-browser`, `push-enrolment`, `push-seams`) is
  // pure. Its explicit capability chunk is the dynamic entry, so these files
  // load with the module and stay off the bootstrap (ADR 0130 §4). `push.ts`
  // is the worker half and is not matched here.
  ["/src/lib/push-", "notifications.web-push", "cap-notifications.web-push"],
  [
    "/src/modules/identity.ceremonies/ClaimDifferentLink",
    "identity.ceremonies",
    "cap-identity.claim-different-link",
  ],
  [
    "/src/modules/identity.local-iam/cli-authorize-panel",
    "identity.local-iam",
    "cli-app-integration-ui",
  ],
  [
    "/src/modules/identity.local-iam/IdentityRailTree",
    "identity.local-iam",
    "identity-local-iam-rail",
  ],
  [
    "/src/modules/identity.local-iam/lazy-routes",
    "identity.local-iam",
    "identity-local-iam-authorize-route",
  ],
  [
    "/src/modules/identity.local-iam/AuthorizeConsentScreen",
    "identity.local-iam",
    "identity-local-iam-authorize-consent",
  ],
  [
    "/src/modules/identity.local-iam/cli-authorize-pairing-form",
    "identity.local-iam",
    "cli-app-integration-ui",
  ],
  [
    "/src/modules/identity.local-iam/cli-authorize-paired-panel",
    "identity.local-iam",
    "cli-app-integration-ui",
  ],
  [
    "/src/modules/identity.local-iam/cli-authorize-mint-proof",
    "identity.local-iam",
    "cli-app-integration-ui",
  ],
  [
    "/src/modules/identity.local-iam/cli-authorize-panel-model",
    "identity.local-iam",
    "cli-app-integration-ui",
  ],
  // Pairing and signing primitives also serve live peer trust. Keep the
  // authorization UI above in its own chunk so live sharing does not load
  // the identity capability through this shared crypto dependency.
  [
    "/packages/app-core/src/lib/cli-app-integration/",
    "identity.local-iam",
    "cli-app-integration-crypto",
  ],
  // The organization settings model is a pure directory leaf. At the 32 KB
  // merge floor Rollup can fold it into main although every value importer
  // is lazy. Keep the model in its own owner chunk without loading the full
  // directory UI when a configured identity connection requests it.
  [
    "/packages/app-core/src/lib/org-signin.ts",
    "enterprise.directory-provisioning",
    "directory-signin-model",
  ],
  // Keep the shared broker binding separate from both its panels and runtime.
  // Folding it into main makes the optional capability statically reachable;
  // folding it into the runtime makes session-connections import that runtime
  // before its own policy and tutorial constants have initialized.
  [
    "/packages/app-core/src/lib/model-keys/active",
    "connectors.external",
    "model-key-state",
  ],
  // Panels call these pure predicates before capability activation. Sharing
  // their chunk with the activation runtime creates the same reverse edge.
  [
    "/src/modules/connectors.external/native-oauth-resource-runtime.ts",
    "connectors.external",
    "native-oauth-resource-runtime",
  ],
];

export function lazyLeafChunk(id, entry) {
  const sdk = secretBackendSdkChunk(id, entry);
  if (sdk) return sdk;
  const path = toPosix(id);
  for (const [dir, capability, name] of LAZY_LEAVES) {
    if (!path.includes(dir)) continue;
    const pinSharedVaultLeaf =
      entry.classification === "shared" &&
      dir.startsWith("/packages/app-core/src/lib/vault/");
    const pinSharedCliAppLeaf =
      entry.classification === "shared" &&
      dir.startsWith("/packages/app-core/src/lib/cli-app-integration/");
    const pinAppCoreCliAppCrypto =
      dir === "/packages/app-core/src/lib/cli-app-integration/";
    if (
      entry.capability === capability ||
      pinSharedVaultLeaf ||
      pinSharedCliAppLeaf ||
      pinAppCoreCliAppCrypto
    )
      return name;
  }
  return undefined;
}
