import type { Provider } from "@opensesame/app-core/lib/connections.js";
import { embeddedCatalogSeams } from "@opensesame/app-core/lib/embedded-catalog.js";
import { vi } from "vitest";

/** Keep embedded catalog reads/writes in the Connections suite's fixture. */
export function installEmbeddedCatalogFixture() {
  const originalEmbeddedCatalogSeams = {
    ...embeddedCatalogSeams,
    bundledProviders: embeddedCatalogSeams.bundledProviders,
  };
  embeddedCatalogSeams.readEmbeddedProviders = () =>
    Promise.resolve(embeddedCatalogSeams.bundledProviders);
  embeddedCatalogSeams.writeEmbeddedProviders = vi
    .fn()
    .mockResolvedValue(undefined);

  return originalEmbeddedCatalogSeams;
}

export function gitProvider(
  id = "git",
  displayName = id === "git" ? "Git" : id,
): Provider {
  return {
    id,
    displayName,
    category: "backup_recovery",
    docsUrl: "https://git-scm.com/docs/gitcredentials",
    authKind: "configuration",
    supportsRefresh: false,
    configured: false,
    autoConfigurable: false,
    missingConfig: [],
    callbackUrl: null,
    scopes: [],
    egress: { scheme: "https", authorities: [], pathPrefixes: [] },
    operations: ["git.fetch", "git.push"],
    configurationFields: [],
  };
}
