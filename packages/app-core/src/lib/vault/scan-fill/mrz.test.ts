import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import {
  isMrzType,
  modelFolder,
  mrzFieldsFromText,
  mrzSeams,
  readMrz,
} from "./mrz.js";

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
    mrzSeams.start = async () => ({
      read: async () => {
        calls.push("read");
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
