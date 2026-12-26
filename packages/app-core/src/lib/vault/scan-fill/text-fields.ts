/**
 * Scan to fill from printed text: a payment card's front, or the account
 * details on a bank statement or cheque. The picture is recognized on this
 * device (`mrz.ts` runs the bundled Tesseract); this file only reads text.
 *
 * Every number that has a check is checked by the vault's own formats before
 * it fills a field: a card number must pass Luhn and name a brand, an IBAN its
 * mod-97 check, a routing number its ABA checksum. Fields without a check
 * (expiry, cardholder, security code, account number, SWIFT) are read only
 * where their layout or label makes them unambiguous, and are left empty
 * otherwise. The person checks every field before saving.
 */

import { isString } from "@opensesame/os-domain";
import { parseItemFormat } from "@opensesame/vault-core";
import type { FieldValues } from "@opensesame/vault-item-types";
import { ibanLength } from "../field-formatters/finance.js";
import { recognizeText } from "./mrz.js";

/** The item types this reads from printed text. */
export const TEXT_TYPES = ["card", "bank-account"] as const;
export type TextType = (typeof TEXT_TYPES)[number];

export function isTextType(typeId: string): typeId is TextType {
  return TEXT_TYPES.some((type) => type === typeId);
}

function linesOf(text: string): string[] {
  return text
    .split(/\r?\n/u)
    .map((line) => line.replaceAll(/\s+/gu, " ").trim())
    .filter(Boolean);
}

/** Digits read as letters on embossed or printed numbers. */
function digitsOf(run: string): string {
  return run
    .replaceAll(/[OQD]/gu, "0")
    .replaceAll(/[Il|]/gu, "1")
    .replaceAll(/[^0-9]/gu, "");
}

type Pan = Readonly<{ number: string; brand: string; line: number }>;

/**
 * The card number in a run, tried whole and then cut back one printed group
 * at a time, so a run that reads on into the next field ("… 4242 12") still
 * gives its number. A number is never cut inside a printed group.
 */
function panFrom(
  run: string,
): Readonly<{ number: string; brand: string }> | null {
  const groups = run.split(/[ -]/u);
  for (let count = groups.length; count > 0; count -= 1) {
    const match = parseItemFormat(
      "card",
      digitsOf(groups.slice(0, count).join("")),
    );
    const number = match?.values.number;
    const brand = match?.values.brand;
    if (isString(number) && isString(brand)) return { number, brand };
  }
  return null;
}

function findPan(lines: readonly string[]): Pan | null {
  for (const [line, text] of lines.entries()) {
    // A date on the number's line ("… 4242 12/28") is not part of it.
    const undated = text.replaceAll(/(?<!\d)\d{1,2}\/\d{2,4}(?!\d)/gu, " ");
    for (const run of undated.match(
      // Not joined to a word before it: the O of "NO" is not a zero.
      /(?<![A-Za-z0-9])[0-9OQDIl|](?:[ -]?[0-9OQDIl|]){11,18}/gu,
    ) ?? []) {
      const pan = panFrom(run);
      if (pan) return { ...pan, line };
    }
  }
  return null;
}

type Expiry = Readonly<{ month: string; year: string }>;

/** The latest month/year on the card: a "valid from" date comes first. */
function findExpiry(text: string): Expiry | null {
  let best: Expiry | null = null;
  for (const [, month = "", year = ""] of text.matchAll(
    /(?<!\d)(0[1-9]|1[0-2]) ?[/-] ?(\d{4}|\d{2})(?!\d)/gu,
  )) {
    const full = year.length === 2 ? `20${year}` : year;
    if (!best || `${full}${month}` > `${best.year}${best.month}`) {
      best = { month, year: full };
    }
  }
  return best;
}

const NOT_A_NAME =
  /\b(?:VALID|THRU|GOOD|FROM|EXP|EXPIRES|MONTH|YEAR|BANK|DEBIT|CREDIT|CARD|VISA|MASTERCARD|AMEX|AMERICAN|EXPRESS|DISCOVER|MEMBER|SINCE|PLATINUM|GOLD|CLASSIC|WORLD|BUSINESS|SIGNATURE|ELECTRONIC|ONLY|AUTHORI[SZ]ED|CVV|CVC|CUSTOMER|SERVICE)\b/u;

function isName(line: string): boolean {
  const words = line.split(" ");
  return (
    words.length >= 2 &&
    words.length <= 4 &&
    /^[A-Z][A-Z'.-]*(?: [A-Z][A-Z'.-]*)+$/u.test(line) &&
    !NOT_A_NAME.test(line)
  );
}

// A brand mark often sits on the name's line, as in "JANE Q PUBLIC VISA".
const TRAILING_MARK = /(?: (?:VISA|MASTERCARD|AMEX|DISCOVER|DEBIT|CREDIT))+$/u;

/** A name in capitals, looked for after the number first, then above it. */
function findCardholder(lines: readonly string[], after: number): string {
  const order = [...lines.slice(after + 1), ...lines.slice(0, after).reverse()];
  return (
    order.map((line) => line.replace(TRAILING_MARK, "")).find(isName) ?? ""
  );
}

/** Amex prints four digits; the other brands three. */
function findCode(text: string, brand: string): string {
  const length = brand === "American Express" ? 4 : 3;
  const match =
    /\b(?:CVV2?|CVC2?|CID|CSC|SECURITY CODE)\b\D{0,6}(\d{3,4})\b/u.exec(
      text.toUpperCase(),
    );
  const code = match?.[1] ?? "";
  return code.length === length ? code : "";
}

/** Card fields from recognized text, or null when it holds no card number. */
export function cardFieldsFromText(text: string): FieldValues | null {
  const lines = linesOf(text);
  const pan = findPan(lines);
  if (!pan) return null;
  const expiry = findExpiry(text);
  const found = {
    number: pan.number,
    brand: pan.brand,
    expMonth: expiry?.month ?? "",
    expYear: expiry?.year ?? "",
    cardholder: findCardholder(lines, pan.line),
    code: findCode(text, pan.brand),
  };
  return filled(Object.entries(found));
}

/** Only the fields that were read. */
function filled(entries: readonly (readonly [string, string])[]): FieldValues {
  return Object.fromEntries(entries.filter(([, value]) => value !== ""));
}

function checked(format: string, value: string, field: string): string {
  const parsed = parseItemFormat("bank-account", value, format)?.values[field];
  return isString(parsed) ? parsed : "";
}

/**
 * Spaces are dropped to join an IBAN's groups, which also joins whatever
 * follows it on the line ("… 32 GBP"), so each start is tried at every
 * length its country issues (any IBAN length, longest first, for a
 * country not listed) until one passes its check.
 */
function findIban(text: string): string {
  for (const line of linesOf(text.toUpperCase())) {
    const compact = line.replaceAll(" ", "");
    for (const start of compact.matchAll(/[A-Z]{2}\d{2}/gu)) {
      const rest = compact.slice(start.index);
      const issued = ibanLength(rest.slice(0, 2));
      const longest = Math.min(issued ?? 34, rest.length);
      const shortest = issued ?? 15;
      for (let length = longest; length >= shortest; length -= 1) {
        const iban = checked("iban", rest.slice(0, length), "iban");
        if (iban) return iban;
      }
    }
  }
  return "";
}

/** A routing number; a bare run that is the labelled account is not one. */
function findRouting(text: string, account: string): string {
  const labeled =
    /\b(?:ROUTING|ABA|RTN|TRANSIT)\b[^0-9]{0,24}(\d{9})(?!\d)/u.exec(
      text.toUpperCase(),
    )?.[1];
  if (labeled) return checked("aba-routing-number", labeled, "routingNumber");
  for (const [run] of text.matchAll(/(?<!\d)\d{9}(?!\d)/gu)) {
    if (run === account) continue;
    const routing = checked("aba-routing-number", run, "routingNumber");
    if (routing) return routing;
  }
  return "";
}

/**
 * A labelled account number, read whole: a masked one ("1234 **** 5678"),
 * one with letters, or one too long fills nothing, never a prefix of it.
 */
function findAccountNumber(text: string): string {
  const match =
    /\b(?:ACCOUNT|ACCT|A\/C)(?: ?(?:NO|NUMBER|#))?\.? ?[:#]? ?(\d(?:[ -]?\d)*)(.*)$/mu.exec(
      text.toUpperCase(),
    );
  // A run that goes on into a mask or into letters ("12345678AB") is not
  // read whole here, so it fills nothing rather than its digits.
  if (/^(?:[ -]*[*X•·]|[A-Z])/u.test(match?.[2] ?? "")) return "";
  const digits = (match?.[1] ?? "").replaceAll(/\D/gu, "");
  return digits.length >= 4 && digits.length <= 17 ? digits : "";
}

function findSwift(text: string): string {
  return (
    /\b(?:SWIFT|BIC)(?: ?CODE)?\b ?[:#]? ?([A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?)\b/u.exec(
      text.toUpperCase(),
    )?.[1] ?? ""
  );
}

/** A labelled holder as a person's name: the last word is the surname. */
function findHolder(text: string): FieldValues {
  const name =
    /\bAccount (?:holder|name)\b ?:? ?([A-Za-z][A-Za-z'. -]{1,60}[A-Za-z])$/imu
      .exec(text)?.[1]
      ?.trim() ?? "";
  const words = name.split(" ");
  const last = words.pop() ?? "";
  if (words.length === 0) return {};
  return { accountHolder: { first: words.join(" "), last } };
}

/** A short heading line that names a bank, such as "Specimen Bank plc". */
function findBank(lines: readonly string[]): string {
  return (
    lines.find(
      (line) =>
        line.length <= 40 &&
        /\bbank\b/iu.test(line) &&
        !/[\d:]/u.test(line) &&
        !/\b(?:account|statement|routing|transit)\b/iu.test(line),
    ) ?? ""
  );
}

/**
 * Bank fields from recognized text, or null when it holds no account,
 * routing, IBAN or SWIFT code: a bank's name alone is not enough to fill.
 */
export function bankFieldsFromText(text: string): FieldValues | null {
  const account = findAccountNumber(text);
  const routingNumber = findRouting(text, account);
  const numbers = filled(
    Object.entries({
      iban: findIban(text),
      routingNumber,
      accountNumber: account === routingNumber ? "" : account,
      swift: findSwift(text),
    }),
  );
  if (Object.keys(numbers).length === 0) return null;
  const bank = filled([["bank", findBank(linesOf(text))]]);
  return { ...bank, ...findHolder(text), ...numbers };
}

/** Field values for `type` from recognized text, or null when none. */
export function textFieldsFromText(
  text: string,
  type: TextType,
): FieldValues | null {
  return type === "card" ? cardFieldsFromText(text) : bankFieldsFromText(text);
}

/**
 * Field values from a photo of a card or bank document, or null when it
 * holds none this can read. Throws when the recognizer cannot start.
 */
export async function readTextFields(
  picture: Blob,
  type: TextType,
): Promise<FieldValues | null> {
  const text = await recognizeText(picture, null);
  return text === null ? null : textFieldsFromText(text, type);
}
