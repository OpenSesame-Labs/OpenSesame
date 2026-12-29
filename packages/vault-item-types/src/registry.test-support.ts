import { loadPack, packEntries } from "./packs.js";

/** Load every pack, so a test sees the whole built-in corpus. */
export async function loadEveryPack(): Promise<void> {
  await Promise.all(packEntries().map((entry) => loadPack(entry.id)));
}

/** A minimal community definition the registry suites install and vary. */
export function communityDefinition(
  id: string,
  {
    publisher = "https://community.test",
    version = "1.0.0",
    ...fields
  }: {
    publisher?: string;
    version?: string;
    title?: string;
    plural?: string;
    extension?: string;
  } = {},
): string {
  return JSON.stringify({
    apiVersion: "opensesame.dev/v1alpha1",
    kind: "VaultItemType",
    metadata: { id, version, publisher },
    spec: {
      title: "Community type",
      plural: "Community types",
      extension: ".ct",
      ...fields,
      summary: "Installed at runtime, with no build.",
      categories: ["other"],
      sections: [
        {
          id: "main",
          title: "Main",
          fields: [{ id: "label", type: "string", label: "Label" }],
        },
      ],
      native: { secret: null, trailer: [{ key: "label", field: "label" }] },
      cxf: { credential: "custom-fields" },
      subtitle: ["label"],
      search: ["label"],
    },
  });
}
