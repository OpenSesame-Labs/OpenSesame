/**
 * Save-time format checks for a typed item.
 *
 * A manifest stays inert. This walks its fields, and runs `validate` only
 * where a platform formatter exists and the canonical value is non-empty.
 * Empty and still-incomplete values stay ok. The first failure, in
 * definition order, is the one save reports. A record part's id is the DOM
 * id `fieldId.partId` (and a repeated row is `fieldId.index`).
 */

import { isString } from "@opensesame/os-domain";
import {
  FIELD_TYPES,
  type FieldDefinition,
  type FieldValue,
  type FieldValues,
  type ItemTypeDefinition,
  definitionFields,
} from "@opensesame/vault-item-types";
import { fieldFormatterFor } from "./registry.js";
import type { FieldFormatter, FieldFormatterContext } from "./types.js";

export type TypedItemFormatIssue = {
  readonly message: string;
  readonly fieldId: string;
};

function flattenValues(values: FieldValues): Record<string, string> {
  const flat: Record<string, string> = {};
  for (const [key, value] of Object.entries(values)) {
    if (isString(value)) {
      flat[key] = value;
      continue;
    }
    if (value === undefined || Array.isArray(value)) continue;
    for (const [partId, text] of Object.entries(value)) {
      if (isString(text)) flat[`${key}.${partId}`] = text;
    }
  }
  return flat;
}

function recordParts(value: FieldValue | undefined): Record<string, string> {
  if (value === undefined || isString(value) || Array.isArray(value)) {
    return {};
  }
  const parts: Record<string, string> = {};
  for (const [partId, text] of Object.entries(value)) {
    if (isString(text)) parts[partId] = text;
  }
  return parts;
}

/**
 * Sibling scalars, plus the record under the caret as bare part ids.
 * Matches the editor context a formatter already reads while typing.
 */
function contextFor(
  flat: Readonly<Record<string, string>>,
  fieldId: string,
  parts: Readonly<Record<string, string>>,
): FieldFormatterContext {
  const values: Record<string, string> = { ...flat };
  for (const [partId, text] of Object.entries(parts)) {
    values[partId] = text;
    values[`${fieldId}.${partId}`] = text;
  }
  return { values };
}

function rejectIfInvalid(
  formatter: FieldFormatter,
  raw: string,
  fieldId: string,
  context: FieldFormatterContext,
): TypedItemFormatIssue | null {
  if (formatter.canonicalize(raw, context) === "") return null;
  const result = formatter.validate(raw, context);
  if (result.ok) return null;
  return { message: result.message, fieldId };
}

function checkRecord(
  typeId: string,
  field: FieldDefinition,
  value: FieldValue | undefined,
  flat: Readonly<Record<string, string>>,
): TypedItemFormatIssue | null {
  const parts = recordParts(value);
  const context = contextFor(flat, field.id, parts);
  for (const part of FIELD_TYPES[field.type].parts) {
    const formatter = fieldFormatterFor(typeId, field.id, part.id);
    if (!formatter) continue;
    const issue = rejectIfInvalid(
      formatter,
      parts[part.id] ?? "",
      `${field.id}.${part.id}`,
      context,
    );
    if (issue) return issue;
  }
  return null;
}

function checkField(
  typeId: string,
  field: FieldDefinition,
  value: FieldValue | undefined,
  flat: Readonly<Record<string, string>>,
): TypedItemFormatIssue | null {
  if (FIELD_TYPES[field.type].valueKind === "record") {
    return checkRecord(typeId, field, value, flat);
  }
  const formatter = fieldFormatterFor(typeId, field.id);
  if (!formatter) return null;
  const context: FieldFormatterContext = { values: flat };
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const entry = value[index];
      if (!isString(entry)) continue;
      const issue = rejectIfInvalid(
        formatter,
        entry,
        `${field.id}.${index}`,
        context,
      );
      if (issue) return issue;
    }
    return null;
  }
  if (value !== undefined && !isString(value)) return null;
  return rejectIfInvalid(
    formatter,
    isString(value) ? value : "",
    field.id,
    context,
  );
}

/** The first format failure on a typed item, or null when save may proceed. */
export function typedItemFormatIssues(
  definition: ItemTypeDefinition,
  values: FieldValues,
): TypedItemFormatIssue | null {
  const typeId = definition.metadata.id;
  const flat = flattenValues(values);
  for (const field of definitionFields(definition)) {
    const issue = checkField(typeId, field, values[field.id], flat);
    if (issue) return issue;
  }
  return null;
}
