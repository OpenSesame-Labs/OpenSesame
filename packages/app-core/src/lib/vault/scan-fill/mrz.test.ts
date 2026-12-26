import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { fillCard, newItemDraft } from "../new-draft.js";
import { wasmUrlLeavesOrigin } from "./barcode.js";
import {
  isMrzType,
  modelFolder,
  mrzFieldsFromText,
  mrzSeams,
  readMrz,
} from "./mrz.js";
import {
  bankFieldsFromText,
  cardFieldsFromText,
  isTextType,
  readTextFields,
} from "./text-fields.js";

// ICAO 9303 specimens (Utopia, a country that does not exist): not a person.
const TD3 = [
  "P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<",
  "L898902C36UTO7408122F1204159ZE184226B<<<<<10",
];
const TD1 = [
  "I<UTOD231458907<<<<<<<<<<<<<<<",
  "7408122F1204159UTO<<<<<<<<<<<6",
  "ERIKSSON<<ANNA<MARIA<<<<<<<<<<",
];

/** A synthetic passport whose countries have ISO codes, built by check digit. */
function checkDigit(input: string): string {
  let sum = 0;
  [...input].forEach((char, index) => {
    const value = /\d/u.test(char)
      ? Number(char)
      : char === "<"
        ? 0
        : char.charCodeAt(0) - 55;
    sum += value * ([7, 3, 1][index % 3] ?? 1);
  });
  return String(sum % 10);
}

function passport(country: string): string[] {
  const number = "X1234567<";
  const birth = "900101";
  const expiry = "350101";
  const personal = "<".repeat(14);
  const body = `${number}${checkDigit(number)}${country}${birth}${checkDigit(birth)}M${expiry}${checkDigit(expiry)}${personal}${checkDigit(personal)}`;
  const composite = checkDigit(
    `${body.slice(0, 10)}${body.slice(13, 20)}${body.slice(21, 43)}`,
  );
  return [
    `P<${country}SPECIMEN<<TEST<CASE`.padEnd(44, "<"),
    `${body}${composite}`,
  ];
}

const realStart = mrzSeams.start;

afterEach(() => {
  mrzSeams.start = realStart;
});

describe("machine-readable zone", () => {
  it("knows which types it reads", () => {
    expect(isMrzType("passport")).toBe(true);
    expect(isMrzType("identity-document")).toBe(true);
    expect(isMrzType("drivers-license")).toBe(false);
  });

  it("fills a passport from its two lines, with the name split at <<", () => {
    const text = `UTOPIA PASSPORT\nSurname / Nom\n${TD3.join("\n")}\n`;
    expect(mrzFieldsFromText(text, "passport")).toEqual({
      issuingCountry: "UTO",
      documentNumber: "L898902C3",
      documentType: "ordinary",
      fullName: { first: "ANNA MARIA", last: "ERIKSSON" },
      nationality: "UTO",
      dateOfBirth: "1974-08-12",
      sex: "F",
      expiresAt: "2012-04-15",
    });
  });

  it("gives countries their two-letter codes", () => {
    const fields = mrzFieldsFromText(passport("GBR").join("\n"), "passport");
    expect(fields).toEqual(
      expect.objectContaining({
        issuingCountry: "GB",
        nationality: "GB",
        fullName: { first: "TEST CASE", last: "SPECIMEN" },
        sex: "M",
      }),
    );
  });

  it("repairs what recognition usually gets wrong", () => {
    // Spaces, a lost filler, « for <, and O and I where digits belong.
    const [first = "", second = ""] = TD3;
    const noisy = [
      first.replace("<<ANNA", " « ANNA").slice(0, 41),
      `${second.slice(0, 13)}74O8I22${second.slice(20)}`.replace("ZE", "ZE "),
    ].join("\n");
    expect(mrzFieldsFromText(noisy, "passport")).toEqual(
      expect.objectContaining({
        documentNumber: "L898902C3",
        dateOfBirth: "1974-08-12",
      }),
    );
  });

  it("refuses a zone whose check digits fail", () => {
    const [first = "", second = ""] = TD3;
    const wrong = `${second.slice(0, 13)}7408132${second.slice(20)}`;
    expect(mrzFieldsFromText(`${first}\n${wrong}`, "passport")).toBeNull();
    expect(mrzFieldsFromText("no zone here", "passport")).toBeNull();
  });

  it("reads only the layout of the type being filled", () => {
    expect(mrzFieldsFromText(TD3.join("\n"), "identity-document")).toBeNull();
    expect(mrzFieldsFromText(TD1.join("\n"), "identity-document")).toEqual({
      documentKind: "identity card",
      documentNumber: "D23145890",
      issuingCountry: "UTO",
      fullName: { first: "ANNA MARIA", last: "ERIKSSON" },
      dateOfBirth: "1974-08-12",
      expiresAt: "2012-04-15",
    });
  });
});

/** A PNG header that declares its size; the pixels are never decoded here. */
function png(width: number, height: number): Blob {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  bytes.set(
    [..."IHDR"].map((char) => char.charCodeAt(0)),
    12,
  );
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return new Blob([bytes], { type: "image/png" });
}

describe("readMrz", () => {
  it("recognizes the photo, ends the worker and fills from the text", async () => {
    const calls: string[] = [];
    mrzSeams.start = async (alphabet) => ({
      read: async () => {
        calls.push(alphabet?.endsWith("<") ? "read" : "read-any");
        return TD3.join("\n");
      },
      end: async () => {
        calls.push("end");
      },
    });
    const fields = await readMrz(png(800, 600), "passport");
    expect(fields?.documentNumber).toBe("L898902C3");
    expect(calls).toEqual(["read", "end"]);
  });

  it("never starts the recognizer for an empty or oversize picture", async () => {
    let started = 0;
    mrzSeams.start = async () => {
      started += 1;
      throw new Error("not reached");
    };
    await expect(readMrz(new Blob([]), "passport")).resolves.toBeNull();
    await expect(readMrz(png(5000, 4000), "passport")).resolves.toBeNull();
    await expect(
      readMrz(new Blob(["not an image"]), "passport"),
    ).resolves.toBeNull();
    expect(started).toBe(0);
  });

  it("refuses wasm URLs that leave the origin", () => {
    expect(wasmUrlLeavesOrigin("https://cdn.example/reader.wasm")).toBe(true);
    expect(wasmUrlLeavesOrigin("HTTP://cdn.example/reader.wasm")).toBe(true);
    expect(wasmUrlLeavesOrigin("file:///tmp/reader.wasm")).toBe(true);
    expect(wasmUrlLeavesOrigin("data:application/wasm,AA==")).toBe(true);
    expect(wasmUrlLeavesOrigin("javascript:alert(1)")).toBe(true);
    expect(wasmUrlLeavesOrigin("//cdn.example/reader.wasm")).toBe(true);
    expect(wasmUrlLeavesOrigin("\\\\cdn.example\\reader.wasm")).toBe(true);
    expect(wasmUrlLeavesOrigin("ht tp://cdn.example/reader.wasm")).toBe(true);
    expect(wasmUrlLeavesOrigin("/@fs/tmp/reader.wasm")).toBe(false);
    expect(wasmUrlLeavesOrigin("/scan-fill/reader.wasm")).toBe(false);
  });

  it("fetches the model only from a folder of this app", () => {
    expect(modelFolder("/OpenSesame/assets/ocr-abc/eng.traineddata.gz")).toBe(
      "/OpenSesame/assets/ocr-abc",
    );
    expect(modelFolder("/assets/eng.traineddata-abc.gz")).toBeNull();
    expect(modelFolder("https://cdn.example/eng.traineddata.gz")).toBeNull();
    expect(modelFolder("//cdn.example/eng.traineddata.gz")).toBeNull();
  });

  it("names no CDN and keeps the model out of IndexedDB", () => {
    const source = readFileSync(new URL("./mrz.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/jsdelivr|unpkg|https?:\/\//u);
    expect(source).toMatch(/workerBlobURL: false/u);
    expect(source).toMatch(/cacheMethod: "none"/u);
  });
});

describe("printed text", () => {
  // Test numbers that card networks and banks publish: not anyone's.
  it("fills a card from its front, taking the later of two dates", () => {
    const text =
      "WORLD BANK\nPLATINUM\n4242 4242 4242 4242\nVALID FROM 01/22 THRU 12/28\nJANE Q PUBLIC\nVISA";
    expect(cardFieldsFromText(text)).toEqual({
      number: "4242424242424242",
      brand: "Visa",
      expMonth: "12",
      expYear: "2028",
      cardholder: "JANE Q PUBLIC",
    });
    // As read from a photo: the brand mark on the name's line.
    expect(
      cardFieldsFromText("4242 4242 4242 4242\nJANE Q PUBLIC VISA")?.cardholder,
    ).toBe("JANE Q PUBLIC");
  });

  it("repairs letters read in a number, and reads a labelled code", () => {
    const fields = cardFieldsFromText(
      "3782 82246 31OOO5\nCID 1234\nMEMBER SINCE 19\nJ SMITH-JONES",
    );
    expect(fields).toEqual({
      number: "378282246310005",
      brand: "American Express",
      cardholder: "J SMITH-JONES",
      code: "1234",
    });
    expect(cardFieldsFromText("4242 4242 4242 4242\nCVV 1234")?.code).toBe(
      undefined,
    );
  });

  it("reads a number with the expiry on its line", () => {
    expect(cardFieldsFromText("4242 4242 4242 4242 12/28")).toEqual({
      number: "4242424242424242",
      brand: "Visa",
      expMonth: "12",
      expYear: "2028",
    });
  });

  it("cuts a run back only at a printed group", () => {
    expect(cardFieldsFromText("4242 4242 4242 4242 12")?.number).toBe(
      "4242424242424242",
    );
    expect(cardFieldsFromText("CARD NO 4242 4242 4242 4242")?.number).toBe(
      "4242424242424242",
    );
    expect(cardFieldsFromText("CARD 4242 4242 4242 4242")?.number).toBe(
      "4242424242424242",
    );
    // A misread digit must not leave a shorter number that passes Luhn.
    expect(cardFieldsFromText("4222 2222 2222 2333")).toBeNull();
  });

  it("fills nothing from a number that fails its check", () => {
    expect(cardFieldsFromText("4242 4242 4242 4243\nJANE PUBLIC")).toBeNull();
    expect(cardFieldsFromText("no card here")).toBeNull();
  });

  it("reads checked bank numbers and labelled ones", () => {
    const text =
      "Specimen Bank plc\nAccount statement, December 2026\nAccount holder: Jane Public\nIBAN: GB82 WEST 1234 5698 7654 32\nBIC: NWBKGB2L\nRouting number 011000015\nAccount No. 0001 2345 6789";
    expect(bankFieldsFromText(text)).toEqual({
      bank: "Specimen Bank plc",
      accountHolder: { first: "Jane", last: "Public" },
      iban: "GB82WEST12345698765432",
      routingNumber: "011000015",
      accountNumber: "000123456789",
      swift: "NWBKGB2L",
    });
    expect(bankFieldsFromText("IBAN GB82 WEST 1234 5698 7654 33")).toBeNull();
    expect(bankFieldsFromText("Call 123456789 for help")).toBeNull();
    expect(bankFieldsFromText("World Bank\nAccount holder: Jane")).toBeNull();
    // An IBAN with more on its line, and a labelled account that would pass
    // a routing number's check, keep their meaning.
    expect(
      bankFieldsFromText("IBAN: GB82 WEST 1234 5698 7654 32 GBP BIC: NWBKGB2L"),
    ).toEqual({ iban: "GB82WEST12345698765432", swift: "NWBKGB2L" });
    // "…32USD" passes mod 97 too; a GB IBAN is 22 characters.
    expect(
      bankFieldsFromText("IBAN: GB82 WEST 1234 5698 7654 32 USD")?.iban,
    ).toBe("GB82WEST12345698765432");
    expect(
      bankFieldsFromText("Account No. 1234 **** **** 5678\nBIC: NWBKGB2L"),
    ).toEqual({ swift: "NWBKGB2L" });
    expect(
      bankFieldsFromText("Account No. 1234 5678 9012 3456 7890\nBIC: NWBKGB2L"),
    ).toEqual({ swift: "NWBKGB2L" });
    expect(bankFieldsFromText("Account No. 12345678AB\nBIC: NWBKGB2L")).toEqual(
      { swift: "NWBKGB2L" },
    );
    expect(bankFieldsFromText("Specimen Bank\nAccount No. 123456780")).toEqual({
      bank: "Specimen Bank",
      accountNumber: "123456780",
    });
  });

  it("reads a picture with no alphabet limit", async () => {
    const asked: (string | null)[] = [];
    mrzSeams.start = async (alphabet) => {
      asked.push(alphabet);
      return {
        read: async () => "4242 4242 4242 4242",
        end: async () => undefined,
      };
    };
    expect(isTextType("card")).toBe(true);
    expect(isTextType("passport")).toBe(false);
    await expect(readTextFields(png(800, 500), "card")).resolves.toEqual({
      number: "4242424242424242",
      brand: "Visa",
    });
    expect(asked).toEqual([null]);
  });
});

describe("fillCard", () => {
  it("puts a read value on the card's own field and ignores the rest", () => {
    const card = newItemDraft("card");
    if (card.kind !== "card") throw new Error("expected a card draft");
    expect(fillCard(card, "number", "4242424242424242")).toMatchObject({
      number: "4242424242424242",
    });
    expect(fillCard(card, "expMonth", "12")).toMatchObject({ expMonth: "12" });
    expect(fillCard(card, "name", "Taken over")).toBe(card);
    expect(fillCard(card, "id", "other")).toBe(card);
  });
});
