import type {
  CxfCredentialId,
  FieldDefinition,
  ItemTypeDefinition,
  NativeProjection,
} from "@opensesame/vault-item-types";

type Fixture = {
  id: string;
  version?: string;
  publisher?: string;
  title: string;
  plural?: string;
  extension: string;
  summary: string;
  categories?: string[];
  section?: string;
  fields?: FieldDefinition[];
  native?: NativeProjection;
  credential?: CxfCredentialId;
  subtitle?: string[];
  search?: string[];
};

/** Defaults describe the single-field manifests edited in Settings. */
export function itemManifest(input: Fixture, space?: number) {
  const { id, title, extension, summary } = input;
  const section = input.section ?? "s";
  const subtitle = input.subtitle ?? [];
  const definition: ItemTypeDefinition = {
    apiVersion: "opensesame.dev/v1alpha1",
    kind: "VaultItemType",
    metadata: {
      id,
      version: input.version ?? "1.0.0",
      publisher: input.publisher ?? "https://community.test",
    },
    spec: {
      title,
      plural: input.plural ?? `${title}s`,
      extension,
      summary,
      categories: input.categories ?? [],
      sections: [
        {
          id: section,
          title: section.charAt(0).toUpperCase() + section.slice(1),
          fields: input.fields ?? [{ id: "a", type: "string", label: "A" }],
        },
      ],
      native: input.native ?? { secret: "a", trailer: [] },
      cxf: { credential: input.credential ?? "custom-fields" },
      subtitle,
      search: input.search ?? subtitle,
    },
  };
  return JSON.stringify(definition, null, space);
}

export function community(
  id: string,
  title: string,
  plural: string,
  extension: string,
) {
  return itemManifest({
    id,
    title,
    plural,
    extension,
    summary: "Installed at runtime.",
    categories: ["other"],
    section: "main",
    fields: [{ id: "label", type: "string", label: "Label" }],
    native: { secret: null, trailer: [{ key: "label", field: "label" }] },
    subtitle: ["label"],
  });
}

export const RESIDENT_ID = itemManifest({
  id: "resident-id",
  title: "Resident ID",
  extension: ".rid",
  summary: "A national residence permit.",
  categories: ["identity"],
  section: "card",
  fields: [
    { id: "country", type: "country", label: "Country", required: true },
    { id: "permitNumber", type: "concealed", label: "Permit number" },
    { id: "expiresAt", type: "date", label: "Expires" },
  ],
  native: {
    secret: "permitNumber",
    trailer: [
      { key: "country", field: "country" },
      { key: "expires_at", field: "expiresAt" },
    ],
  },
  credential: "identity-document",
  subtitle: ["country", "expiresAt"],
  search: ["country"],
});
