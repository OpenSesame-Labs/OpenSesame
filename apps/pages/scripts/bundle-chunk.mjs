import { readFileSync } from "node:fs";

/** Keep Vite's warning aligned with the hardened entry-asset budget. */
export const entryChunkWarningKb = Math.ceil(
  JSON.parse(
    readFileSync(
      new URL("../../../tools/quality/bundle-budgets.json", import.meta.url),
      "utf8",
    ),
  ).profiles.builds["minimal-local-hardened"].budgets.largestAsset * 1.024,
);

// These sheets already load together. Keep the first document's rules
// ahead of the gate's, and keep both groups out of OAuth return documents.
const startupSheets = new Map([
  ...[
    "components/command-bar",
    "components/connections-tree",
    "components/statusline",
    "components/wordmark",
    "sections/vault",
    "sections/vault/path-field",
    "styles",
  ].map((file) => [file, "startup-styles"]),
  ...[
    "components/status-mark",
    "screens/door",
    "components/vault-shell-skeleton",
    "tutorial/gate-seat",
    "components/context-menu/context-menu",
    "components/inline-recommendations",
    "components/glyph",
    "screens/capabilities/capabilities",
    "screens/unlock",
  ].map((file) => [file, "gate-styles"]),
]);

/**
 * Keep the client renderer out of the entry chunk. A hardened profile's
 * largest asset is `main`, and react-dom is what puts it over the 693 KiB
 * ceiling. `includeDependenciesRecursively: false` (capability-compose) keeps each name
 * to the files matched here, so the entry imports the renderer instead of
 * carrying its source.
 */
export function bundleChunk(id) {
  const path = id.split("\\").join("/");
  // Evaluate CSP-safe schema configuration before any imported schema chunks,
  // including hardened profiles that emit no dedicated workers.
  if (path.endsWith("/packages/app-core/src/lib/zod-jitless.ts")) {
    return "schema-csp";
  }
  if (/\/node_modules\/(?:react-dom|react|scheduler|preact)\//.test(path)) {
    return "react-dom";
  }
  if (
    path.includes("/node_modules/react-router/") ||
    path.includes("/node_modules/react-router-dom/")
  ) {
    return "react-router";
  }
  // Keep optional inference out of the shared vault chunk Rollup loads at boot.
  if (
    path.endsWith("/packages/app-core/src/lib/model-provider.ts") ||
    path.endsWith("/packages/app-core/src/lib/browser-inference.ts")
  ) {
    return "local-inference";
  }
  // The device-identity and device-inbox walks import this chunk by the
  // file name `device-identity-host-*.js`. A pure chunk under
  // `codeSplitting.minSize` is folded into a neighbour, and the name
  // disappears (`assets/undefined`). Manual chunks are not folded.
  if (path.includes("/lib/device-identity-host.ts")) {
    return "device-identity-host";
  }
  // Curves are shared by lazy features. Hashes also serve bootstrap, so
  // leave all hash modules to Rollup: grouping them with curves would pull
  // the lazy curves onto the first page. Noble v2 hashes live at the package
  // root rather than under /esm/.
  if (
    path.includes("/node_modules/@noble/curves/") &&
    !path.includes("/node_modules/@noble/curves/esm/")
  ) {
    return "noble-crypto";
  }
  // P8-2 peer trust: handshake.ts, webcrypto.ts, and peers.ts are emitted
  // into more than one lazy chunk (the live session graph and the sharing
  // UI). One chunk keeps a single copy. The bootstrap entry already imports
  // the shared b64 helper and the peer-trust database name; those stay put.
  // Folding them in here would pull this chunk onto the first page.
  if (
    path.includes("/lib/peer-trust/handshake.ts") ||
    path.includes("/lib/peer-trust/webcrypto.ts") ||
    path.includes("/lib/peer-trust/peers.ts")
  ) {
    return "peer-trust";
  }
  // The SAML certificate adapter imports reflect-metadata before x509 and
  // tsyringe. The lite polyfill is under codeSplitting.minSize, so Rollup
  // can fold it into a parent and run tsyringe's check first. That throw
  // is a vite:preloadError, and the full profile reloads forever. One manual
  // chunk keeps the polyfill ahead of the check. Profiles that never load
  // x509 do not emit it.
  if (
    /\/node_modules\/(?:reflect-metadata|tsyringe|@peculiar\/x509)\//.test(path)
  ) {
    return "reflect-metadata";
  }
  return startupChunk(path);
}

function startupChunk(path) {
  const sheet = path.match(/\/apps\/pages\/src\/(.+)\.css$/);
  if (sheet) return startupSheets.get(sheet[1]);
  // The backup factory needs this adapter at unlock. When bundled with the
  // Connections route its static import pulls every provider form into boot.
  if (
    path.endsWith("/packages/app-core/src/lib/native-azure-secrets-backup.ts")
  ) {
    return "azure-backup-adapter";
  }
  return undefined;
}
