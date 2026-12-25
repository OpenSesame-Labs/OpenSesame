import {
  type FieldFormatterContext,
  fieldFormatterFor,
} from "@opensesame/app-core/lib/vault/field-formatters/index.js";
import { isString } from "@opensesame/os-domain";
import {
  FIELD_TYPES,
  type FieldDefinition,
  type FieldValue,
  type FieldValues,
  displayText,
} from "@opensesame/vault-item-types";

/**
 * A licence number's shape depends on the country and region, so those two
 * lead the document section. Display only: the manifest order is unchanged.
 */
const DRIVERS_LICENSE_LEAD = [
  "issuingCountry",
  "issuingRegion",
  "licenseNumber",
] as const;

export function editorSectionFields(
  typeId: string,
  sectionId: string,
  fields: readonly FieldDefinition[],
): readonly FieldDefinition[] {
  if (typeId !== "drivers-license" || sectionId !== "document") return fields;
  const lead: FieldDefinition[] = [];
  for (const id of DRIVERS_LICENSE_LEAD) {
    const field = fields.find((candidate) => candidate.id === id);
    if (field) lead.push(field);
  }
  const rest = fields.filter(
    (field) => !DRIVERS_LICENSE_LEAD.some((id) => id === field.id),
  );
  return [...lead, ...rest];
}

/** Sibling values a formatter may read, plus the record currently being edited. */
export function fieldFormatterContext(
  values: FieldValues,
  focus?: {
    readonly fieldId: string;
    readonly parts: Readonly<Record<string, string>>;
  },
): FieldFormatterContext {
  const flat: Record<string, string> = {};
  for (const [key, value] of Object.entries(values)) {
    if (isString(value)) {
      flat[key] = value;
      continue;
    }
    if (Array.isArray(value)) continue;
    for (const [partId, text] of Object.entries(value)) {
      if (isString(text)) flat[`${key}.${partId}`] = text;
    }
  }
  if (focus) {
    for (const [partId, text] of Object.entries(focus.parts)) {
      flat[partId] = text;
      flat[`${focus.fieldId}.${partId}`] = text;
    }
  }
  return { values: flat };
}

function shownText(
  typeId: string,
  fieldId: string,
  text: string,
  context: FieldFormatterContext,
  partId?: string,
): string {
  if (text === "") return "";
  const formatter = fieldFormatterFor(typeId, fieldId, partId);
  if (!formatter) return text;
  return formatter.formatDisplay(text, context);
}

/** Read-only text. Formatters group and case it; an empty value stays empty. */
export function formattedFieldText(
  typeId: string,
  field: FieldDefinition,
  value: FieldValue | undefined,
  values: FieldValues,
): string {
  if (value === undefined) return "";
  const spec = FIELD_TYPES[field.type];
  if (spec.valueKind === "record") {
    if (isString(value) || Array.isArray(value))
      return displayText(field, value);
    const context = fieldFormatterContext(values, {
      fieldId: field.id,
      parts: value,
    });
    return spec.parts
      .map((part) =>
        shownText(typeId, field.id, value[part.id] ?? "", context, part.id),
      )
      .filter((text) => text !== "")
      .join(", ");
  }
  if (Array.isArray(value)) {
    const context = fieldFormatterContext(values);
    return value
      .filter(isString)
      .map((text) => shownText(typeId, field.id, text, context))
      .filter((text) => text !== "")
      .join(", ");
  }
  if (!isString(value)) return displayText(field, value);
  return shownText(typeId, field.id, value, fieldFormatterContext(values));
}
