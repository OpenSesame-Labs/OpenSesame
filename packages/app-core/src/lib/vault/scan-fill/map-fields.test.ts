/** @vitest-environment jsdom */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  Random,
  type RandomBytes,
  generateItemFormat,
  parseItemFormat,
} from "@opensesame/vault-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mapOcrFields } from "./map-fields.js";
import { runScanFillPipeline } from "./ocr-engine.js";
import type { OcrEngine, ScanFillFieldCandidate } from "./types.js";

const originalGetContext = HTMLCanvasElement.prototype.getContext;
const originalToBlob = HTMLCanvasElement.prototype.toBlob;

const VISA = "4242424242424242";
const VISA_BAD = "4242424242424243";

const CARD = [
  "JANE Q PUBLIC",
  "4242 4242 4242 4242",
  "VALID THRU 12/28",
  "CVV 123",
].join("\n");

function bytes(seed: number): RandomBytes {
  let state = seed >>> 0;
  return (length) => {
    const out = new Uint8Array(length);
    for (let index = 0; index < length; index += 1) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      out[index] = state & 0xff;
    }
    return out;
  };
}

function canonical(typeId: string, formatId: string): string {
  const generated = generateItemFormat(typeId, {
    formatId,
    random: new Random(bytes(4)),
  });
  if (!generated?.canonical) throw new Error(`${formatId} did not generate`);
  return generated.canonical;
}

function grouped(value: string): string {
  return value.replace(/(.{4})(?=.)/gu, "$1 ");
}

function field(
  fieldId: string,
  value: ScanFillFieldCandidate["value"],
  confidence: ScanFillFieldCandidate["confidence"],
): ScanFillFieldCandidate {
  return { fieldId, value, confidence };
}

afterEach(() => {
  HTMLCanvasElement.prototype.getContext = originalGetContext;
  HTMLCanvasElement.prototype.toBlob = originalToBlob;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("mapOcrFields card", () => {
  it("reads a Luhn-valid PAN, MM/YY expiry, and the cardholder", () => {
    expect(mapOcrFields(CARD, { typeId: "card" })).toEqual([
      field("cardholder", "Jane Q Public", "low"),
      field("brand", "Visa", "high"),
      field("number", VISA, "high"),
      field("expMonth", "12", "low"),
      field("expYear", "2028", "low"),
      field("code", "123", "low"),
    ]);
    expect(mapOcrFields(CARD, { kind: "card" })).toEqual(
      mapOcrFields(CARD, { typeId: "card" }),
    );
  });

  it("keeps a failed checksum at low confidence and omits the brand", () => {
    expect(mapOcrFields(grouped(VISA_BAD), { typeId: "card" })).toEqual([
      field("number", VISA_BAD, "low"),
    ]);
    expect(mapOcrFields(grouped(VISA_BAD))).toEqual([]);
  });

  it("detects a bare PAN without a type, and can focus one field", () => {
    expect(mapOcrFields(grouped(VISA))).toEqual([
      field("brand", "Visa", "high"),
      field("number", VISA, "high"),
    ]);
    expect(mapOcrFields(CARD, { fieldId: "number" })).toEqual([
      field("number", VISA, "high"),
    ]);
    expect(mapOcrFields(CARD, { typeId: "card", fieldId: "expMonth" })).toEqual(
      [field("expMonth", "12", "low")],
    );
  });

  it("reads a PAN that a brand word or a number label would otherwise hide", () => {
    const branded = mapOcrFields("VISA 4242 4242 4242 4242", { typeId: "card" });
    expect(branded).toContainEqual(field("number", VISA, "high"));
    expect(branded).toContainEqual(field("brand", "Visa", "high"));
    const labeled = mapOcrFields("Number: 4242424242424242", { typeId: "card" });
    expect(labeled).toContainEqual(field("number", VISA, "high"));
    expect(labeled).toContainEqual(field("brand", "Visa", "high"));
  });

  it("joins a PAN split across lines and ignores a full issue date", () => {
    const split = ["22150", "4242 4242", "4242 4242"].join("\n");
    expect(mapOcrFields(split, { typeId: "card" })).toEqual([
      field("brand", "Visa", "high"),
      field("number", VISA, "high"),
    ]);
    const zipOnTheLine = `22150 ${grouped(VISA)}`;
    expect(mapOcrFields(zipOnTheLine, { typeId: "card" })).toEqual(
      expect.arrayContaining([
        field("brand", "Visa", "high"),
        field("number", VISA, "high"),
      ]),
    );
    const dated = [
      "JANE PUBLIC",
      grouped(VISA),
      "ISSUED 01/15/2024",
      "VALID THRU 03/30",
    ].join("\n");
    expect(mapOcrFields(dated, { typeId: "card" })).toEqual([
      field("cardholder", "Jane Public", "low"),
      field("brand", "Visa", "high"),
      field("number", VISA, "high"),
      field("expMonth", "03", "low"),
      field("expYear", "2030", "low"),
    ]);
  });

  it("finds a 16-digit PAN inside a digit run longer than the window budget", () => {
    const padded = `${"9".repeat(20)}${VISA}`;
    expect(padded).toHaveLength(36);
    expect(mapOcrFields(padded, { typeId: "card" })).toContainEqual(
      field("number", VISA, "high"),
    );
  });

  it("names an American Express number from the card parser", () => {
    expect(
      mapOcrFields("3782 822463 10005", { typeId: "card" }),
    ).toContainEqual(field("brand", "American Express", "high"));
  });

  it("surfaces a 15-digit Amex PAN joined with its same-line CVV", () => {
    const amex = "378282246310005";
    // Amex prints the four-digit CID after the PAN; OCR joins the line.
    const withCvv = mapOcrFields("3782 822463 10005 1234", { typeId: "card" });
    expect(withCvv).toContainEqual(
      field("number", amex, "high"),
    );
    expect(withCvv).toContainEqual(
      field("brand", "American Express", "high"),
    );
    const withNoise = mapOcrFields("3782822463100058", { typeId: "card" });
    expect(withNoise).toContainEqual(field("number", amex, "high"));
  });
});

function embeddedAccountNumber(iban: string, routing: string): string {
  const digits = iban.replace(/\D/gu, "");
  for (let length = 10; length >= 6; length -= 1) {
    for (let start = 0; start + length <= digits.length; start += 1) {
      const candidate = digits.slice(start, start + length);
      if (candidate === routing) continue;
      const asBank = parseItemFormat("bank-account", candidate);
      if (asBank?.values.routingNumber) continue;
      if (parseItemFormat("card", candidate)) continue;
      return candidate;
    }
  }
  throw new Error("fixture: IBAN has no embeddable account number");
}

describe("mapOcrFields bank account", () => {
  const iban = canonical("bank-account", "iban");
  const routing = canonical("bank-account", "aba-routing-number");
  const accountNumber = embeddedAccountNumber(iban, routing);
  const text = [
    "Bank: OpenSesame Test Bank",
    "Account holder: Ada Lovelace",
    "Type: checking",
    `Account number: ${accountNumber}`,
    `Routing number: ${routing}`,
    `IBAN: ${grouped(iban)}`,
    "SWIFT: OSAMGB2L",
    "PIN: 1234",
    "Branch telephone: 202-555-0100",
    "Branch address: 100 Main Street, Springfield, VA 22150",
    "Online banking: https://bank.example.test",
  ].join("\n");

  it("uses the IBAN and ABA parsers and labels the rest", () => {
    const parsedIban = parseItemFormat("bank-account", grouped(iban));
    const parsedRouting = parseItemFormat("bank-account", routing);
    expect(parsedIban?.values.iban).toBe(iban);
    expect(parsedRouting?.values.routingNumber).toBe(routing);
    const ibanDigits = iban.replace(/\D/gu, "");
    expect(ibanDigits.includes(accountNumber)).toBe(true);
    expect(accountNumber).not.toBe(routing);
    expect(mapOcrFields(text, { typeId: "bank-account" })).toEqual([
      field("bank", "OpenSesame Test Bank", "low"),
      field("accountHolder", { first: "Ada", last: "Lovelace" }, "low"),
      field("accountType", "checking", "low"),
      field("accountNumber", accountNumber, "low"),
      field("routingNumber", routing, "high"),
      field("iban", iban, "high"),
      field("swift", "OSAMGB2L", "low"),
      field("pin", "1234", "low"),
      field("branchPhone", "2025550100", "low"),
      field(
        "branchAddress",
        {
          street1: "100 Main Street",
          city: "Springfield",
          state: "VA",
          postalCode: "22150",
        },
        "low",
      ),
      field("onlineBanking", "https://bank.example.test", "low"),
    ]);
  });

  it("prefers a labeled routing number over an earlier bare 9-digit line", () => {
    const generated = generateItemFormat("bank-account", {
      formatId: "aba-routing-number",
      random: new Random(bytes(11)),
    });
    const bare = generated?.canonical;
    if (!bare) throw new Error("fixture");
    expect(bare).not.toBe(routing);
    const scanned = [bare, "22150-1234", `Routing number: ${routing}`].join(
      "\n",
    );
    expect(
      mapOcrFields(scanned, { typeId: "bank-account" }).find(
        (item) => item.fieldId === "routingNumber",
      ),
    ).toEqual(field("routingNumber", routing, "high"));
  });

  it("returns only the focused routing number", () => {
    expect(
      mapOcrFields(text, { typeId: "bank-account", fieldId: "routingNumber" }),
    ).toEqual([field("routingNumber", routing, "high")]);
  });

  it("detects a bare IBAN without a type", () => {
    expect(mapOcrFields(grouped(iban))).toEqual([field("iban", iban, "high")]);
  });
});

describe("mapOcrFields other types", () => {
  it("reads a health insurance card from labels", () => {
    const text = [
      "Insurer: OpenSesame Health",
      "Plan: Gold PPO",
      "Member id: XQH-10028",
      "Group number: GRP-9",
      "Member name: Jane Q Public",
      "Effective from: 01/01/2024",
      "Expires: 12/31/2028",
      "Member services: (800) 555-0199",
      "Portal: https://members.example.test",
      "Rx BIN: 610014",
      "Rx group: RX99",
    ].join("\n");
    expect(mapOcrFields(text, { typeId: "health-insurance" })).toEqual([
      field("insurer", "OpenSesame Health", "low"),
      field("planName", "Gold PPO", "low"),
      field("memberId", "XQH-10028", "low"),
      field("groupNumber", "GRP-9", "low"),
      field(
        "memberName",
        { first: "Jane", middle: "Q", last: "Public" },
        "low",
      ),
      field("effectiveFrom", "2024-01-01", "low"),
      field("expiresAt", "2028-12-31", "low"),
      field("memberServices", "8005550199", "low"),
      field("portal", "https://members.example.test", "low"),
      field("rxBin", "610014", "low"),
      field("rxGroup", "RX99", "low"),
    ]);
  });

  it("reads a membership card from labels", () => {
    const text = [
      "Organisation: OpenSesame Club",
      "Member number: M10028",
      "Member: Ada Lovelace",
      "Tier: Gold",
      "Joined: 2020-05-01",
      "Expires: 01/01/2030",
      "Telephone: +1 202 555 0148",
      "Portal: https://club.example.test",
    ].join("\n");
    expect(mapOcrFields(text, { typeId: "membership" })).toEqual([
      field("organisation", "OpenSesame Club", "low"),
      field("memberNumber", "M10028", "low"),
      field("memberName", { first: "Ada", last: "Lovelace" }, "low"),
      field("tier", "Gold", "low"),
      field("joinedAt", "2020-05-01", "low"),
      field("expiresAt", "2030-01-01", "low"),
      field("phone", "+12025550148", "low"),
      field("portal", "https://club.example.test", "low"),
    ]);
  });

  it("reads a contact, including an email the format table recognizes", () => {
    const text = [
      "Name: Ada Lovelace",
      "Company: OpenSesame",
      "Role: Analyst",
      "Email: ada@example.test",
      "Telephone: +1 202 555 0148",
      "Address:",
      "100 Main Street",
      "Springfield, VA 22150",
      "Date of birth: 12/10/1815",
    ].join("\n");
    expect(mapOcrFields(text, { typeId: "contact" })).toEqual([
      field("fullName", { first: "Ada", last: "Lovelace" }, "low"),
      field("company", "OpenSesame", "low"),
      field("role", "Analyst", "low"),
      field("emails", ["ada@example.test"], "low"),
      field("phones", ["+12025550148"], "low"),
      field(
        "address",
        {
          street1: "100 Main Street",
          city: "Springfield",
          state: "VA",
          postalCode: "22150",
        },
        "low",
      ),
      field("dateOfBirth", "1815-12-10", "low"),
    ]);
  });

  it("keeps the current two-digit year for births and card dates", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-15T12:00:00.000Z"));
    try {
      expect(
        mapOcrFields("DOB 01/15/26", { typeId: "contact" }),
      ).toContainEqual(field("dateOfBirth", "2026-01-15", "low"));
      expect(
        mapOcrFields("DOB 12/31/26", { typeId: "contact" }),
      ).toContainEqual(field("dateOfBirth", "1926-12-31", "low"));
      expect(mapOcrFields("VALID THRU 12/26", { typeId: "card" })).toEqual(
        expect.arrayContaining([
          field("expMonth", "12", "low"),
          field("expYear", "2026", "low"),
        ]),
      );
      expect(mapOcrFields("VALID THRU 12/28", { typeId: "card" })).toEqual(
        expect.arrayContaining([field("expYear", "2028", "low")]),
      );
      expect(mapOcrFields("VALID THRU 03/30", { typeId: "card" })).toEqual(
        expect.arrayContaining([field("expYear", "2030", "low")]),
      );
      expect(
        mapOcrFields("Joined 12/31/26", { typeId: "membership" }),
      ).toContainEqual(field("joinedAt", "2026-12-31", "low"));
      expect(
        mapOcrFields("Expires 03/30/30", { typeId: "membership" }),
      ).toContainEqual(field("expiresAt", "2030-03-30", "low"));
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads an address block and an account username", () => {
    const envelope = [
      "Ada Lovelace",
      "100 Main Street",
      "Apt 2",
      "Springfield, VA 22150",
      "United States",
    ].join("\n");
    expect(mapOcrFields(envelope, { typeId: "address" })).toEqual([
      field("recipient", { first: "Ada", last: "Lovelace" }, "low"),
      field(
        "postal",
        {
          street1: "100 Main Street",
          street2: "Apt 2",
          city: "Springfield",
          state: "VA",
          postalCode: "22150",
          country: "United States",
        },
        "low",
      ),
    ]);
    expect(mapOcrFields("Username: ada", { kind: "account" })).toEqual([
      field("username", "ada", "low"),
    ]);
    expect(mapOcrFields("ada@example.test", { typeId: "account" })).toEqual([
      field("username", "ada@example.test", "low"),
    ]);
    expect(
      mapOcrFields("Username: ada\nada@example.test", { typeId: "account" }),
    ).toEqual([field("username", "ada", "low")]);
  });

  it("copies a note and ignores prose that has no checksummed format", () => {
    const note = "Remember the gate code.\nIt is on the pad.";
    expect(mapOcrFields(note, { typeId: "note" })).toEqual([
      field("notes", note, "low"),
    ]);
    expect(mapOcrFields(`  ${note}  `, { kind: "note" })).toEqual([
      field("notes", note, "low"),
    ]);
    expect(mapOcrFields("hello\nno document here")).toEqual([]);
    expect(mapOcrFields("   ")).toEqual([]);
    expect(mapOcrFields(CARD, { typeId: "passport" })).toEqual([]);
    expect(mapOcrFields("Phone: 202-555-0148", { fieldId: "phone" })).toEqual(
      [],
    );
  });
});

describe("mapOcrFields checksums", () => {
  it("imports Luhn and IBAN from vault-core", () => {
    const source = readFileSync(
      join(process.cwd(), "src/lib/vault/scan-fill/map-fields.ts"),
      "utf8",
    );
    expect(source).toContain("cardChecksumValid");
    expect(source).toContain("parseItemFormat");
    expect(source).toContain("detectItemFormats");
    expect(source).toContain("bestItemFormat");
    expect(source).not.toMatch(/mod97|ibanCheckDigits/u);
  });
});

describe("runScanFillPipeline heuristics", () => {
  function stubCanvas(): void {
    HTMLCanvasElement.prototype.getContext = function getContext() {
      return {
        save() {},
        restore() {},
        transform() {},
        drawImage() {},
      };
    } as unknown as typeof HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.toBlob = function toBlob(callback) {
      callback?.(new Blob(["prepared"]));
    };
    vi.stubGlobal("createImageBitmap", async () => ({
      width: 400,
      height: 200,
      close() {},
    }));
  }

  it("merges card fields from OCR text and does not fetch", async () => {
    stubCanvas();
    const fetchSpy = vi.fn(() => {
      throw new Error("scan-fill fetched");
    });
    vi.stubGlobal("fetch", fetchSpy);
    const engine: OcrEngine = {
      async recognizeText() {
        return CARD;
      },
      async terminate() {},
    };
    const file = new File([Uint8Array.of(1, 2, 3)], "card.png", {
      type: "image/png",
    });
    const filled = await runScanFillPipeline(file, {
      engine,
      typeId: "card",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(filled.text).toBe(CARD);
    expect(filled.candidates).toEqual(mapOcrFields(CARD, { typeId: "card" }));
    const focused = await runScanFillPipeline(file, {
      engine,
      kind: "card",
      fieldId: "number",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(focused.candidates).toEqual([field("number", VISA, "high")]);
  });
});
