/** @vitest-environment jsdom */
import {
  Random,
  generateItemFormat,
  parseItemFormat,
} from "@opensesame/vault-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MAX_MRZ_SEQUENCES,
  extractStructuredFromText,
} from "./extract-structured.js";
import { mapMrzFields } from "./map-mrz.js";
import { runScanFillOcr, runScanFillPipeline } from "./ocr-engine.js";
import type { OcrEngine, ScanFillMrzTypeId } from "./types.js";

const now = new Date("2026-01-15T12:00:00.000Z");

function source(seed = 1): (length: number) => Uint8Array {
  let state = seed >>> 0;
  return (length) => {
    const bytes = new Uint8Array(length);
    for (let index = 0; index < length; index += 1) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      bytes[index] = state & 0xff;
    }
    return bytes;
  };
}

function random(seed = 1): Random {
  return new Random(source(seed));
}

function specimen(
  typeId: ScanFillMrzTypeId,
  seed = 1,
): {
  canonical: string;
  values: { readonly [key: string]: unknown };
} {
  const generated = generateItemFormat(typeId, { random: random(seed), now });
  if (!generated?.canonical) throw new Error(`no ${typeId} specimen`);
  return { canonical: generated.canonical, values: generated.values };
}

function occlude(
  mrz: string,
  lineIndex: number,
  charIndex: number,
  char: string,
): string {
  const lines = mrz.split("\n");
  const chars = [...(lines[lineIndex] ?? "")];
  chars[charIndex] = char;
  lines[lineIndex] = chars.join("");
  return lines.join("\n");
}

function noisy(mrz: string): string {
  const lines = mrz
    .split("\n")
    .map((line) => line.toLowerCase().split("").join(" "));
  return ["scan note", ...lines, "specimen only"].join("\n");
}

function broken(mrz: string): string {
  return mrz
    .split("\n")
    .flatMap((line) => {
      const mid = Math.floor(line.length / 2);
      return [line.slice(0, mid), line.slice(mid)];
    })
    .join("\n");
}

function prefixed(mrz: string): string {
  const lines = mrz.split("\n");
  return [`NOTE: ${lines[0] ?? ""}`, ...lines.slice(1)].join("\n");
}

function flipCheck(line: string): string {
  const last = line.length - 1;
  const digit = line[last] ?? "0";
  const flipped =
    digit >= "0" && digit <= "8" ? String(Number(digit) + 1) : "1";
  return `${line.slice(0, last)}${flipped}`;
}

function corruptCheck(mrz: string): string {
  const lines = mrz.split("\n");
  lines[1] = flipCheck(lines[1] ?? "");
  return lines.join("\n");
}

function expectRoundTrip(
  typeId: ScanFillMrzTypeId,
  text: string,
  canonical: string,
): void {
  const parsed = parseItemFormat(typeId, canonical);
  if (!parsed) throw new Error(`${typeId} specimen did not parse`);
  const { hits } = extractStructuredFromText(text);
  expect(hits.map((hit) => hit.typeId)).toEqual([typeId]);
  expect(hits[0]?.confidence).toBe("high");
  expect(hits[0]?.mrz).toBe(canonical);
  expect(hits[0]?.candidates).toEqual(
    mapMrzFields(typeId, parsed.values, "high"),
  );
  expect(hits[0]?.candidates.every((item) => item.confidence === "high")).toBe(
    true,
  );
}

const originalGetContext = HTMLCanvasElement.prototype.getContext;
const originalToBlob = HTMLCanvasElement.prototype.toBlob;

afterEach(() => {
  HTMLCanvasElement.prototype.getContext = originalGetContext;
  HTMLCanvasElement.prototype.toBlob = originalToBlob;
  vi.unstubAllGlobals();
});

describe("extractStructuredFromText", () => {
  it("round-trips a synthetic TD3 passport MRZ", () => {
    const passport = specimen("passport");
    expect(passport.canonical).toMatch(/^P<GBR/u);
    expect(passport.values.fullName).toBe("SPECIMEN TEST");
    const { hits } = extractStructuredFromText(passport.canonical);
    expect(
      hits[0]?.candidates.find((item) => item.fieldId === "fullName")?.value,
    ).toBe("TEST SPECIMEN");
    expectRoundTrip("passport", passport.canonical, passport.canonical);
    expectRoundTrip(
      "passport",
      noisy(occlude(passport.canonical, 1, 14, "O")),
      passport.canonical,
    );
    expectRoundTrip("passport", broken(passport.canonical), passport.canonical);
    expectRoundTrip(
      "passport",
      passport.canonical.split("\n").join("  "),
      passport.canonical,
    );
    expectRoundTrip(
      "passport",
      prefixed(passport.canonical),
      passport.canonical,
    );
  });

  it("skips a false anchor inside a prose prefix", () => {
    const passport = specimen("passport");
    const [line1 = "", line2 = ""] = passport.canonical.split("\n");
    expectRoundTrip(
      "passport",
      `SPECIMEN PASSPORT ${line1}\n${line2}`,
      passport.canonical,
    );
    const identity = specimen("identity-document");
    const [id1 = "", id2 = "", id3 = ""] = identity.canonical.split("\n");
    expect(id1).toHaveLength(30);
    expectRoundTrip(
      "identity-document",
      `SPECIMEN ${id1}\n${id2}\n${id3}`,
      identity.canonical,
    );
  });

  it("round-trips a synthetic TD1 identity-card MRZ", () => {
    const identity = specimen("identity-document");
    expect(identity.canonical.startsWith("IDGBR")).toBe(true);
    expectRoundTrip(
      "identity-document",
      identity.canonical,
      identity.canonical,
    );
    expectRoundTrip(
      "identity-document",
      noisy(occlude(identity.canonical, 1, 1, "O")),
      identity.canonical,
    );
    expectRoundTrip(
      "identity-document",
      broken(identity.canonical),
      identity.canonical,
    );
    expectRoundTrip(
      "identity-document",
      identity.canonical.split("\n").join("  "),
      identity.canonical,
    );
    const alternate = `I<${identity.canonical.slice(2)}`;
    expectRoundTrip("identity-document", alternate, alternate);
  });

  it("reads an ICAO country code that uses filler", () => {
    const { canonical } = specimen("passport");
    const second = canonical.split("\n")[1] ?? "";
    const line1 = "P<D<<SPECIMEN<<TEST".padEnd(44, "<");
    const line2 = `${second.slice(0, 10)}D<<${second.slice(13)}`;
    expect(line1).toHaveLength(44);
    expect(line2).toHaveLength(44);
    const mrz = `${line1}\n${line2}`;
    expect(parseItemFormat("passport", mrz)).toBeNull();
    const { hits } = extractStructuredFromText(mrz);
    expect(hits[0]?.confidence).toBe("low");
    expect(hits[0]?.values.issuingCountry).toBe("D");
    expect(hits[0]?.values.nationality).toBe("D");
    const fillers = `${"P<<<<SPECIMEN<<TEST".padEnd(44, "<")}\n${second.slice(0, 10)}<<<${second.slice(13)}`;
    const empty = extractStructuredFromText(fillers).hits[0];
    expect(empty?.confidence).toBe("low");
    expect(empty?.values.issuingCountry).toBeUndefined();
    expect(empty?.values.nationality).toBeUndefined();
  });

  it("keeps a compound surname ahead of the given names", () => {
    const { canonical } = specimen("passport");
    const second = canonical.split("\n")[1] ?? "";
    const line1 = "P<UTOGARCIA<LOPEZ<<ANNA<MARIA".padEnd(44, "<");
    expect(line1).toHaveLength(44);
    const mrz = corruptCheck(`${line1}\n${second}`);
    expect(parseItemFormat("passport", mrz)).toBeNull();
    const hit = extractStructuredFromText(mrz).hits[0];
    expect(hit?.confidence).toBe("low");
    expect(hit?.values.fullName).toBe("GARCIA LOPEZ ANNA MARIA");
    expect(
      hit?.candidates.find((item) => item.fieldId === "fullName")?.value,
    ).toBe("ANNA MARIA GARCIA LOPEZ");
  });

  it("does not let a low-confidence hit consume the rows of a verified MRZ below it", () => {
    const identity = specimen("identity-document");
    const [l1 = "", l2 = "", l3 = ""] = identity.canonical.split("\n");
    expect(identity.canonical).toBe(`${l1}\n${l2}\n${l3}`);
    // A corrupted middle line one row up: the (l1, corrupt, l1) window fails
    // verification but still shows a document number and a name, so it is a
    // low-confidence hit. The real block starts two rows below it and must
    // still be scanned instead of being consumed by the low hit.
    const corrupt = flipCheck(l2);
    expect(parseItemFormat("identity-document", `${l1}\n${corrupt}\n${l1}`)).toBeNull();
    const { hits } = extractStructuredFromText(
      `${l1}\n${corrupt}\n${l1}\n${l2}\n${l3}`,
    );
    expect(hits).toHaveLength(1);
    expect(hits[0]?.confidence).toBe("high");
    expect(hits[0]?.mrz).toBe(identity.canonical);
  });

  it("bounds window search when many OCR lines are longer than a row", () => {
    const { canonical } = specimen("passport");
    const [line1 = "", line2 = ""] = canonical.split("\n");
    const noise = "<".repeat(80);
    const lines = [
      noise,
      noise,
      noise,
      noise,
      `${line1}X`,
      line2,
      noise,
      noise,
      noise,
      noise,
    ];
    expect(MAX_MRZ_SEQUENCES).toBe(32);
    const hit = extractStructuredFromText(lines.join("\n")).hits[0];
    expect(hit?.confidence).toBe("high");
    expect(hit?.mrz.split("\n")[0]).toBe(line1);
  });

  it("searches a window when an exact multiple hides an off-grid row", () => {
    const { canonical } = specimen("passport");
    const [line1 = "", line2 = ""] = canonical.split("\n");
    const glued = `${"<".repeat(4)}${line1}${"<".repeat(40)}`;
    expect(glued.length % 44).toBe(0);
    expect(glued.includes("<")).toBe(true);
    const hit = extractStructuredFromText([glued, line2].join("\n")).hits[0];
    expect(hit?.confidence).toBe("high");
    expect(hit?.mrz.split("\n")[0]).toBe(line1);
  });

  it("searches a width window when a line has one extra character", () => {
    const { canonical } = specimen("passport");
    const lines = canonical.split("\n");
    const noisyLine = `${lines[0] ?? ""}X`;
    const hit = extractStructuredFromText(
      [noisyLine, ...lines.slice(1)].join("\n"),
    ).hits[0];
    expect(hit?.confidence).toBe("high");
    expect(hit?.mrz.split("\n")[0]).toBe(lines[0]);
  });

  it("shows the given name before the surname", () => {
    expect(
      mapMrzFields(
        "passport",
        { fullName: "SPECIMEN ANNA MARIA", issuingCountry: "GBR" },
        "low",
      ).find((item) => item.fieldId === "fullName")?.value,
    ).toBe("ANNA MARIA SPECIMEN");
  });

  it("keeps an Oman TD1 nationality and the ICAO expiry digits", () => {
    const { canonical } = specimen("identity-document");
    const lines = canonical.split("\n");
    const second = lines[1] ?? "";
    expect(second).toHaveLength(30);
    expect(second[14]).toMatch(/[0-9]/u);
    const oman = `${second.slice(0, 15)}OMN${second.slice(18)}`;
    const mrz = [lines[0], oman, lines[2]].join("\n");
    const parsed = parseItemFormat("identity-document", canonical);
    if (!parsed) throw new Error("identity specimen did not parse");
    const hit = extractStructuredFromText(mrz).hits[0];
    expect(hit?.confidence).toBe("high");
    expect(hit?.mrz.split("\n")[1]?.slice(15, 18)).toBe("OMN");
    expect(hit?.values.expiresAt).toBe(parsed.values.expiresAt);
  });

  it("keeps a corrupted check digit at low confidence", () => {
    for (const typeId of ["passport", "identity-document"] as const) {
      const { canonical } = specimen(typeId);
      const parsed = parseItemFormat(typeId, canonical);
      if (!parsed) throw new Error(`${typeId} specimen did not parse`);
      const bad = corruptCheck(canonical);
      expect(parseItemFormat(typeId, bad)).toBeNull();
      const { hits } = extractStructuredFromText(bad);
      expect(hits.map((hit) => hit.typeId)).toEqual([typeId]);
      expect(hits[0]?.confidence).toBe("low");
      expect(hits[0]?.candidates).toEqual(
        mapMrzFields(typeId, parsed.values, "low"),
      );
    }
  });

  it("swaps O and 0 only where that character is the legal one", () => {
    const { canonical } = specimen("passport");
    const parsed = parseItemFormat("passport", canonical);
    if (!parsed) throw new Error("passport specimen did not parse");
    const lines = canonical.split("\n");
    const country = [...(lines[0] ?? "")];
    country[2] = "0";
    const countryHit = extractStructuredFromText(
      `${country.join("")}\n${lines[1] ?? ""}`,
    ).hits[0];
    expect(countryHit?.confidence).toBe("high");
    expect(countryHit?.values.issuingCountry).toBe("OBR");
    expect(countryHit?.values.documentNumber).toBe(
      parsed.values.documentNumber,
    );

    const forced = `O${(lines[1] ?? "").slice(1)}`;
    const numberHit = extractStructuredFromText(`${lines[0] ?? ""}\n${forced}`)
      .hits[0];
    expect(numberHit?.mrz.split("\n")[1]?.startsWith("O")).toBe(true);
    expect(numberHit?.values.documentNumber).toMatch(/^O/u);
  });

  it("reads a current-year birthday as this century on an unchecked MRZ", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-15T12:00:00.000Z"));
    try {
      const line1 = `P<GBRSMITH<<ADA${"<".repeat(29)}`;
      const past = `L898902C30GBR2601150F3012150${"<".repeat(14)}00`;
      const future = `L898902C30GBR2612310F3012150${"<".repeat(14)}00`;
      expect(line1).toHaveLength(44);
      expect(past).toHaveLength(44);
      expect(future).toHaveLength(44);
      const born = extractStructuredFromText(`${line1}\n${past}`).hits[0];
      expect(born?.confidence).toBe("low");
      expect(born?.values.dateOfBirth).toBe("2026-01-15");
      expect(born?.values.expiresAt).toBe("2030-12-15");
      const later = extractStructuredFromText(`${line1}\n${future}`).hits[0];
      expect(later?.confidence).toBe("low");
      expect(later?.values.dateOfBirth).toBe("1926-12-31");
      expect(later?.values.expiresAt).toBe("2030-12-15");
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns no hits when the text has no MRZ", () => {
    expect(extractStructuredFromText("").hits).toEqual([]);
    expect(extractStructuredFromText("hello\nno document here").hits).toEqual(
      [],
    );
  });
});

describe("runScanFillPipeline", () => {
  it("merges OCR text with MRZ candidates and can limit the item type", async () => {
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
    const passport = specimen("passport");
    const parsed = parseItemFormat("passport", passport.canonical);
    if (!parsed) throw new Error("passport specimen did not parse");
    const engine: OcrEngine = {
      async recognizeText() {
        return noisy(passport.canonical);
      },
      async terminate() {},
    };
    const file = new File([Uint8Array.of(1, 2, 3)], "passport.png", {
      type: "image/png",
    });
    const filled = await runScanFillPipeline(file, {
      engine,
      typeId: "passport",
    });
    expect(filled.text).toBe(noisy(passport.canonical));
    expect(filled.candidates).toEqual(
      mapMrzFields("passport", parsed.values, "high"),
    );
    const otherType = await runScanFillPipeline(file, {
      engine,
      typeId: "identity-document",
    });
    expect(otherType.text).toBe(filled.text);
    expect(otherType.candidates).toEqual([]);
    await expect(runScanFillOcr(file, engine, 160)).resolves.toMatchObject({
      text: filled.text,
      candidates: filled.candidates,
    });
  });
});
