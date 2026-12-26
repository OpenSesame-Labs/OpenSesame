/**
 * Builtin `(typeId, fieldId[, partId])` → formatter map.
 * Manifests stay inert; only these platform ids are wired.
 */
export { formatCardExpiry } from "./card.js";

import {
  cardCodeFormatter,
  cardExpMonthFormatter,
  cardExpYearFormatter,
  cardNumberFormatter,
  licenseKeyFormatter,
} from "./card.js";

export type { UsDriverLicenseRule } from "./drivers-license.js";
export { usDriverLicenseRules } from "./drivers-license.js";

import { driversLicenseNumberFormatter } from "./drivers-license.js";
import {
  accountNumberFormatter,
  cryptoAddressFormatter,
  ibanFormatter,
  pinFormatter,
  routingNumberFormatter,
  swiftFormatter,
} from "./finance.js";

export {
  type AppliedFieldEdit,
  applyFieldEdit,
  caretAfterSlots,
  normalizeCountryCode,
} from "./generic.js";

import { isString } from "@opensesame/os-domain";
import {
  FIELD_TYPES,
  type FieldDefinition,
  type FieldValue,
  type FieldValues,
  type ItemTypeDefinition,
  definitionFields,
} from "@opensesame/vault-item-types";
import { referenceCodeFormatter } from "./generic.js";
import {
  identityDocumentNumberFormatter,
  passportNumberFormatter,
  phoneFormatter,
} from "./identity.js";
import { countryFormatter, postalCodeFormatter } from "./postal.js";

/** Current editor values. Cross-field rules (a licence's country) read these. */
export type FieldFormatterContext = {
  readonly values: Readonly<Record<string, string>>;
};

/** What an `<input>` should advertise. `pattern` is rare: separators break it. */
export type FieldInputAttributes = {
  readonly inputMode?:
    | "none"
    | "text"
    | "tel"
    | "url"
    | "email"
    | "numeric"
    | "decimal"
    | "search";
  readonly autoCapitalize?:
    | "off"
    | "none"
    | "on"
    | "sentences"
    | "words"
    | "characters";
  readonly autoComplete?: string;
  readonly enterKeyHint?:
    | "enter"
    | "done"
    | "go"
    | "next"
    | "previous"
    | "search"
    | "send";
  readonly pattern?: string;
};

/**
 * Empty and still-incomplete values are ok. A checksum or shape is checked
 * once the value can no longer grow into a valid one.
 */
export type FieldValidation = {
  readonly ok: boolean;
  readonly message: string;
};

/** The input's text and caret after one edit. `value` is the display form. */
export type FieldEdit = {
  readonly value: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
};

export type FieldFormatter = {
  /** Unformatted value to store. Idempotent on its own output. */
  canonicalize(value: string, context?: FieldFormatterContext): string;
  /** Grouped, cased form to show. Separators are not stored. */
  formatDisplay(value: string, context?: FieldFormatterContext): string;
  /**
   * Drop characters the field cannot hold, insert separators, and put the
   * caret after an auto-inserted separator.
   */
  applyEdit(
    value: string,
    selectionStart: number,
    selectionEnd: number,
    context?: FieldFormatterContext,
  ): FieldEdit;
  /** Checksum or shape. Empty is ok; a partial value stays ok. */
  validate(value: string, context?: FieldFormatterContext): FieldValidation;
  inputAttributes(context?: FieldFormatterContext): FieldInputAttributes;
};

const formatters = new Map<string, FieldFormatter>();

function bind(
  formatter: FieldFormatter,
  typeId: string,
  fieldId: string,
  partId?: string,
): void {
  const key = partId
    ? `${typeId}\0${fieldId}\0${partId}`
    : `${typeId}\0${fieldId}`;
  formatters.set(key, formatter);
}

function bindParts(
  formatter: FieldFormatter,
  partId: string,
  fields: readonly (readonly [string, string])[],
): void {
  for (const [typeId, fieldId] of fields) {
    bind(formatter, typeId, fieldId, partId);
  }
}

const memberIdFormatter = referenceCodeFormatter({ min: 4, max: 32 });
const groupNumberFormatter = referenceCodeFormatter({ min: 2, max: 32 });

const ADDRESS_FIELDS = [
  ["address", "postal"],
  ["contact", "address"],
  ["drivers-license", "address"],
  ["identity-document", "address"],
  ["bank-account", "branchAddress"],
] as const;

bind(cardNumberFormatter, "card", "number");
bind(cardExpMonthFormatter, "card", "expMonth");
bind(cardExpYearFormatter, "card", "expYear");
bind(cardCodeFormatter, "card", "code");

bind(ibanFormatter, "bank-account", "iban");
bind(routingNumberFormatter, "bank-account", "routingNumber");
bind(swiftFormatter, "bank-account", "swift");
bind(accountNumberFormatter, "bank-account", "accountNumber");
bind(pinFormatter, "bank-account", "pin");
bind(pinFormatter, "crypto-wallet", "pin");
bind(phoneFormatter, "bank-account", "branchPhone");

bind(driversLicenseNumberFormatter, "drivers-license", "licenseNumber");
bind(countryFormatter, "drivers-license", "issuingCountry");
bind(countryFormatter, "passport", "issuingCountry");
bind(countryFormatter, "passport", "nationality");
bind(countryFormatter, "identity-document", "issuingCountry");

bind(passportNumberFormatter, "passport", "documentNumber");
bind(identityDocumentNumberFormatter, "identity-document", "documentNumber");

bind(memberIdFormatter, "health-insurance", "memberId");
bind(groupNumberFormatter, "health-insurance", "groupNumber");
bind(phoneFormatter, "health-insurance", "memberServices");
bind(memberIdFormatter, "membership", "memberId");
bind(memberIdFormatter, "membership", "memberNumber");
bind(groupNumberFormatter, "membership", "groupNumber");
bind(phoneFormatter, "membership", "phone");
bind(phoneFormatter, "membership", "phones");

bind(phoneFormatter, "contact", "phone");
bind(phoneFormatter, "contact", "phones");
bind(phoneFormatter, "address", "phone");
bind(phoneFormatter, "health-insurance", "phone");

bindParts(postalCodeFormatter, "postalCode", ADDRESS_FIELDS);
bindParts(countryFormatter, "country", ADDRESS_FIELDS);

bind(cryptoAddressFormatter, "crypto-wallet", "address");
bind(cryptoAddressFormatter, "crypto-wallet", "addresses");

bind(licenseKeyFormatter, "software-license", "licenseKey");

/** The formatter for a builtin field, or null when the field is free text. */
export function fieldFormatterFor(
  typeId: string,
  fieldId: string,
  partId?: string,
): FieldFormatter | null {
  if (partId) {
    return formatters.get(`${typeId}\0${fieldId}\0${partId}`) ?? null;
  }
  return formatters.get(`${typeId}\0${fieldId}`) ?? null;
}

export type TypedItemFormatIssue = {
  readonly message: string;
  readonly fieldId: string;
};

/** The record under the caret, by its bare part ids. */
export type FormatterFocus = {
  readonly fieldId: string;
  readonly parts: Readonly<Record<string, string>>;
};

type TextEntry = readonly [string, string];

function textEntries(values: FieldValues): TextEntry[] {
  return Object.entries(values).flatMap(([key, value]): TextEntry[] => {
    if (isString(value)) return [[key, value]];
    if (value === undefined || Array.isArray(value)) return [];
    return Object.entries(value).flatMap(([partId, text]): TextEntry[] =>
      isString(text) ? [[`${key}.${partId}`, text]] : [],
    );
  });
}

function recordEntries(value: FieldValue | undefined): TextEntry[] {
  if (value === undefined || isString(value) || Array.isArray(value)) {
    return [];
  }
  return Object.entries(value).flatMap(([partId, text]): TextEntry[] =>
    isString(text) ? [[partId, text]] : [],
  );
}

/**
 * Sibling scalars and record parts (as `field.part`), plus the record under
 * the caret as bare part ids. The editor and the save check read the same.
 */
export function fieldFormatterContext(
  values: FieldValues,
  focus?: FormatterFocus,
): FieldFormatterContext {
  const focused = focus
    ? Object.entries(focus.parts).flatMap(([partId, text]): TextEntry[] => [
        [partId, text],
        [`${focus.fieldId}.${partId}`, text],
      ])
    : [];
  return {
    values: Object.fromEntries([...textEntries(values), ...focused]),
  };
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
  values: FieldValues,
): TypedItemFormatIssue | null {
  const parts = Object.fromEntries(recordEntries(value));
  const context = fieldFormatterContext(values, { fieldId: field.id, parts });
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
  values: FieldValues,
): TypedItemFormatIssue | null {
  if (FIELD_TYPES[field.type].valueKind === "record") {
    return checkRecord(typeId, field, value, values);
  }
  const formatter = fieldFormatterFor(typeId, field.id);
  if (!formatter) return null;
  const context = fieldFormatterContext(values);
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
  for (const field of definitionFields(definition)) {
    const issue = checkField(typeId, field, values[field.id], values);
    if (issue) return issue;
  }
  return null;
}
