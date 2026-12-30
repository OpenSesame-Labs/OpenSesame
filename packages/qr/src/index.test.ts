import { readFileSync } from "node:fs";
import {
  InteractionLinkError,
  buildInteractionUrl,
} from "@opensesame/ceremony-kit";
import { assertSourceOrder } from "@opensesame/testing";
import { describe, expect, it } from "vitest";
import {
  QrEncodeError,
  encodeInteractionQr,
  encodeInteractionQrTerminal,
  encodeQrSize,
  encodeQrSvg,
  encodeQrTerminal,
} from "./index.js";

function source(file: string) {
  return readFileSync(new URL(file, import.meta.url), "utf8");
}

function checkSvg(encode: typeof encodeQrSvg, payload: string) {
  const options = { pixelSize: 4, border: 2 };
  const svg = encode(payload, options);
  expect(svg).toBe(encode(payload, options));
  expect(svg.startsWith("<svg")).toBe(true);
  return svg;
}

describe("encodeQrSvg", () => {
  it("rejects an empty payload", () => {
    expect(() => encodeQrSvg("")).toThrow(QrEncodeError);
    expect(() => encodeQrSvg("   ")).toThrow(/empty/u);
  });

  it("returns a deterministic SVG for a fixed payload", () => {
    const svg = checkSvg(
      encodeQrSvg,
      "https://example.test/device?user_code=ABCD-EFGH",
    );
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain("#000000");
  });
});

describe("encodeQrTerminal", () => {
  it("returns a multi-line Unicode block QR", () => {
    const text = encodeQrTerminal("ABCD-EFGH");
    expect(text.split("\n").length).toBeGreaterThan(4);
    expect(encodeQrSize("ABCD-EFGH")).toBeGreaterThan(10);
  });
});

describe("PACT — QR payload fence", () => {
  it("adversarial: empty payload is refused before encode", () => {
    assertSourceOrder(source("encode.ts"), [
      "function assertPayload",
      "if (!trimmed)",
      "throw new QrEncodeError",
    ]);
    expect(() => encodeQrTerminal("")).toThrow(QrEncodeError);
    expect(() => encodeQrTerminal("   ")).toThrow(QrEncodeError);
  });

  it("property: the same payload encodes to a stable matrix size", () => {
    const sizes = Array.from({ length: 16 }, () => encodeQrSize("opensesame"));
    expect(new Set(sizes).size).toBe(1);
    expect(sizes[0]).toBeGreaterThan(0);
  });

  it("chaos: concurrent encodes of one payload stay identical", async () => {
    const rows = await Promise.all(
      Array.from({ length: 16 }, () =>
        Promise.resolve().then(() => encodeQrTerminal("opensesame")),
      ),
    );
    expect(new Set(rows).size).toBe(1);
  });

  it("contract: QrEncodeError is the only public encode failure", () => {
    const encode = () => encodeQrTerminal("");
    expect(encode).toThrow(QrEncodeError);
    expect(encode).toThrow(expect.objectContaining({ name: "QrEncodeError" }));
  });
});

const REF = `i_${"a".repeat(24)}.${"b".repeat(32)}`;
const LINK = buildInteractionUrl("https://ceremonies.example", REF);

describe("encodeInteractionQr", () => {
  function expectRefusal(
    url: string,
    error: typeof InteractionLinkError | typeof QrEncodeError,
  ) {
    for (const encode of [encodeInteractionQr, encodeInteractionQrTerminal]) {
      expect(() => encode(url)).toThrow(error);
    }
  }

  it("encodes a canonical interaction link", () => {
    checkSvg(encodeInteractionQr, LINK);
    expect(
      encodeInteractionQrTerminal(LINK).split("\n").length,
    ).toBeGreaterThan(4);
  });

  it("refuses credential material before any encoding happens", () => {
    // Structural, not incidental: the deny-list check is the first thing on
    // both paths, so no matrix ever exists for a link carrying a bearer.
    assertSourceOrder(source("interaction.ts"), [
      "export function encodeInteractionQr",
      "assertInteractionPayload(url);",
      "return encodeQrSvg",
      "function assertInteractionPayload",
      "assertNoForbiddenParams(url);",
      "parseInteractionUrl(url) === null",
      "throw new QrEncodeError",
    ]);
    for (const hostile of [
      "https://ceremonies.example/i/x?token=osc_clm_abc.def",
      `${LINK}?access_token=ya29.SECRET`,
      `${LINK}#accessToken=ya29.SECRET`,
      `${LINK}?apiKey=k`,
    ]) {
      expectRefusal(hostile, InteractionLinkError);
    }
  });

  it("refuses a payload that is not a canonical interaction link", () => {
    for (const wrong of [
      "https://ceremonies.example/device?user_code=ABCD-EFGH",
      "javascript:alert(1)",
      `http://evil.example/i/${REF}`,
      "",
    ]) {
      expectRefusal(wrong, QrEncodeError);
    }
  });
});
