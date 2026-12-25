/**
 * Telephone numbers. Stored as digits, with a leading `+` when the person
 * typed one. NANP numbers gain the familiar groups; other countries group
 * by threes after the plus.
 */
import { maskedFormatter, statusValidation, validInput } from "./generic.js";
import type {
  FieldFormatter,
  FieldInputAttributes,
  FieldValidation,
} from "./types.js";

function canonicalPhone(value: string): string {
  const plus = value.trim().startsWith("+");
  const digits = value.replaceAll(/\D/gu, "").slice(0, plus ? 15 : 11);
  return plus ? `+${digits}` : digits;
}

function formatNanp(national: string, withCountry: boolean): string {
  const digits = national.slice(0, 10);
  const prefix = withCountry ? "+1 " : "";
  if (digits.length === 0) return withCountry ? "+1" : "";
  if (digits.length < 3) return `${prefix}(${digits}`;
  if (digits.length === 3) return `${prefix}(${digits}) `;
  const head = `${prefix}(${digits.slice(0, 3)}) ${digits.slice(3, 6)}`;
  if (digits.length < 6) return head;
  if (digits.length === 6) return `${head}-`;
  return `${head}-${digits.slice(6)}`;
}

function formatInternational(digits: string): string {
  let out = "+";
  for (let index = 0; index < digits.length; index += 1) {
    if (index > 0 && index % 3 === 0) out += " ";
    out += digits.charAt(index);
  }
  // A trailing group separator only while the number is still short of
  // a plausible international length. A finished number stays put.
  if (digits.length > 0 && digits.length % 3 === 0 && digits.length < 8) {
    out += " ";
  }
  return out;
}

function formatPhone(canonical: string): string {
  if (canonical.startsWith("+")) {
    const digits = canonical.slice(1);
    if (digits.startsWith("1")) return formatNanp(digits.slice(1), true);
    return formatInternational(digits);
  }
  if (canonical.length > 10 && canonical.startsWith("1")) {
    return formatNanp(canonical.slice(1), true);
  }
  return formatNanp(canonical, false);
}

function nanpValid(national: string): boolean {
  if (national.length !== 10) return false;
  const area = national.charAt(0);
  const exchange = national.charAt(3);
  return area >= "2" && area <= "9" && exchange >= "2" && exchange <= "9";
}

const PHONE_INVALID = "That telephone number isn't valid.";

function rejectPhone(message = PHONE_INVALID): FieldValidation {
  return statusValidation("invalid", message);
}

/** `+1` plus a national number. Shorter than 10 digits is still being typed. */
function validateNanpNational(national: string): FieldValidation {
  if (national.length < 10) return validInput;
  if (national.length === 10 && nanpValid(national)) return validInput;
  return rejectPhone();
}

function validateInternational(digits: string): FieldValidation {
  if (digits.length <= 15) return validInput;
  return rejectPhone("That telephone number is too long.");
}

function validatePlus(canonical: string): FieldValidation {
  const digits = canonical.slice(1);
  if (digits.startsWith("1")) return validateNanpNational(digits.slice(1));
  return validateInternational(digits);
}

function validateBare(canonical: string): FieldValidation {
  if (canonical.length < 10) return validInput;
  // A leading 1 may still be the country code of an 11-digit number.
  if (canonical.length === 10 && canonical.startsWith("1")) return validInput;
  if (canonical.length === 10 && nanpValid(canonical)) return validInput;
  if (
    canonical.length === 11 &&
    canonical.startsWith("1") &&
    nanpValid(canonical.slice(1))
  ) {
    return validInput;
  }
  return rejectPhone();
}

export const phoneFormatter: FieldFormatter = maskedFormatter({
  canonicalize: canonicalPhone,
  format: formatPhone,
  validate(canonical) {
    if (canonical.length === 0 || canonical === "+") return validInput;
    if (canonical.startsWith("+")) return validatePlus(canonical);
    return validateBare(canonical);
  },
  inputAttributes(): FieldInputAttributes {
    return {
      inputMode: "tel",
      autoCapitalize: "off",
      autoComplete: "tel",
      enterKeyHint: "next",
    };
  },
});
