import type { Provider } from "@opensesame/app-core/lib/connections.js";
import { nativeCatalogConfiguration } from "@opensesame/app-core/lib/native-catalog-configuration.js";
import type { NativeConnectorDescriptor } from "./native-connector-ui.js";

export function nativeCatalogConfigurationDescriptor(
  provider: Provider,
  available: boolean,
): NativeConnectorDescriptor | null {
  const contract = nativeCatalogConfiguration(provider.id);
  if (!contract) return null;
  return {
    providerId: provider.id,
    name: provider.displayName,
    docsUrl: provider.docsUrl,
    methods: [
      {
        id: "native-local",
        label: "Local configuration",
        available,
        unavailableKind: available ? undefined : "runtime-inactive",
        unavailableReason: available
          ? undefined
          : "Enable External connectors and open your own vault to save this configuration on this device.",
        instructions: `Your vault encrypts these settings. OpenSesame checks them on this device without contacting ${provider.displayName} or confirming account access.`,
        fields: available
          ? (provider.configurationFields ?? []).map((field) => ({
              id: field.name,
              label: field.label,
              kind: "text",
              secret: field.secret,
              required: field.required,
              help: field.secret
                ? "Encrypted in this vault and hidden after saving."
                : undefined,
            }))
          : [],
        scopeGroups: [],
      },
    ],
    actions: [],
    disconnectExplanation:
      "Remove deletes settings on this device only. Your provider keeps its data and access permissions.",
  };
}
