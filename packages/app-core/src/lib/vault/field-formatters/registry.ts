/**
 * Builtin `(typeId, fieldId[, partId])` → formatter map.
 * Manifests stay inert; only these platform ids are wired.
 */
import {
  accountNumberFormatter,
  ibanFormatter,
  pinFormatter,
  routingNumberFormatter,
} from "./banking.js";
import {
  cardCodeFormatter,
  cardExpMonthFormatter,
  cardExpYearFormatter,
  cardNumberFormatter,
} from "./card.js";
import { cryptoAddressFormatter } from "./crypto.js";
import { driversLicenseNumberFormatter } from "./drivers-license.js";
import { referenceCodeFormatter } from "./generic.js";
import {
  identityDocumentNumberFormatter,
  passportNumberFormatter,
} from "./passport.js";
import { phoneFormatter } from "./phone.js";
import { countryFormatter, postalCodeFormatter } from "./postal.js";
import { licenseKeyFormatter } from "./software-license.js";
import { swiftFormatter } from "./swift.js";
import type { FieldFormatter } from "./types.js";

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
