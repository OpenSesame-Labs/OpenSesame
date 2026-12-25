/**
 * IBAN (ISO 13616) and US ABA routing-number checksums.
 *
 * Item-format parsers and the field editors share this module. A manifest
 * still cannot name an algorithm (ADR 0087); these stay platform code.
 */

const ABA_WEIGHTS = [3, 7, 1, 3, 7, 1, 3, 7] as const;

/** ISO 7064 mod-97-10 remainder. `value` is the rearranged IBAN body. */
export function ibanMod97(value: string): number {
  let remainder = 0;
  for (const char of value) {
    if (char >= "0" && char <= "9") {
      remainder = (remainder * 10 + Number(char)) % 97;
      continue;
    }
    const code = char.charCodeAt(0) - 55;
    remainder = (remainder * 100 + code) % 97;
  }
  return remainder;
}

/** Two check digits that make `country` + digits + `bban` pass mod-97. */
export function ibanCheckDigits(country: string, bban: string): string {
  const check = 98 - ibanMod97(`${bban}${country}00`);
  return String(check).padStart(2, "0");
}

/**
 * Compact uppercase IBAN whose rearranged mod-97 remainder is 1.
 * Callers strip spaces and uppercase first; this does not.
 */
export function validIban(value: string): boolean {
  return (
    /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/u.test(value) &&
    ibanMod97(`${value.slice(4)}${value.slice(0, 4)}`) === 1
  );
}

/**
 * Check digit for the first eight digits of an ABA routing number.
 * The weights are 3, 7, 1, 3, 7, 1, 3, 7.
 */
export function abaCheckDigit(prefix: string): number {
  let sum = 0;
  for (let index = 0; index < ABA_WEIGHTS.length; index += 1) {
    sum += (ABA_WEIGHTS[index] ?? 0) * Number(prefix.charAt(index));
  }
  return (10 - (sum % 10)) % 10;
}

/** Nine digits whose last digit is the ABA check digit. */
export function abaValid(value: string): boolean {
  if (!/^\d{9}$/u.test(value)) return false;
  return abaCheckDigit(value.slice(0, 8)) === Number(value.charAt(8));
}
