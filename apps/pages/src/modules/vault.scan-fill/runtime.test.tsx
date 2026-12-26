/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  NO_SIDE_EFFECTS,
  expectLifecycle,
  importUnderSpies,
  runtimeOf,
} from "../runtime-test-kit.js";
import { createTestContext } from "../test-context.js";
import type * as Runtime from "./runtime.js";
import {
  SCANNED_TYPE,
  ScanBarcode,
  readLicenceBarcode,
  scanBarcodeSeams,
} from "./ScanBarcode.js";

/** A synthetic AAMVA record: fixtures, not a person. */
function payload(): string {
  const body = "DLDAQT12345678\nDCSPUBLIC\nDACJANE\nDBB02011990\r";
  const prefix = "@\n\u001e\rANSI 6360000900";
  const offset = String(prefix.length + 12).padStart(4, "0");
  const length = String(body.length).padStart(4, "0");
  return `${prefix}01DL${offset}${length}${body}`;
}

let runtime: typeof Runtime;

function pick(name = "back.png") {
  const input = screen.getByTestId("scan-fill-picture");
  const file = new File([new Uint8Array([1, 2, 3])], name, {
    type: "image/png",
  });
  fireEvent.change(input, { target: { files: [file] } });
}

const realRead = scanBarcodeSeams.read;

afterEach(() => {
  cleanup();
  scanBarcodeSeams.read = realRead;
});

describe("vault.scan-fill runtime", () => {
  it("imports with no fetch, timer, DOM or storage side effect", async () => {
    const loaded = await importUnderSpies(() => import("./runtime.js"));
    runtime = loaded.module;
    expect(loaded.effects).toEqual(NO_SIDE_EFFECTS);
    expect(runtime.capabilityRuntime.capability).toBe("vault.scan-fill");
  });

  it("contributes one draft assist and nothing else", async () => {
    await expectLifecycle(runtimeOf(runtime), {
      capability: "vault.scan-fill",
      kinds: ["item-draft-assist"],
      count: 1,
    });
    const t = createTestContext();
    const handle = await runtime.capabilityRuntime.activate(t.ctx);
    const [assist] = t.entries("item-draft-assist");
    expect(assist?.id).toBe("scan-barcode");
    expect(assist?.suggest).toBeUndefined();
    await handle.dispose();
  });
});

describe("ScanBarcode", () => {
  it("finds no licence in a picture that is not one", async () => {
    await expect(readLicenceBarcode(new Blob([]))).resolves.toBeNull();
  });

  it("draws only on a driving licence draft that can be filled", () => {
    const { rerender } = render(
      <ScanBarcode typeId="login" onApply={() => {}} onFill={() => {}} />,
    );
    expect(screen.queryByRole("button")).toBeNull();
    rerender(<ScanBarcode typeId={SCANNED_TYPE} onApply={() => {}} />);
    expect(screen.queryByRole("button")).toBeNull();
    rerender(
      <ScanBarcode
        typeId={SCANNED_TYPE}
        onApply={() => {}}
        onFill={() => {}}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Scan the licence barcode" }),
    ).toBeTruthy();
  });

  it("fills the draft from the barcode and says how much it filled", async () => {
    const picture = new Blob([payload()]);
    scanBarcodeSeams.read = async () => {
      const { aamvaCandidatesFromText } = await import(
        "@opensesame/app-core/lib/vault/scan-fill/aamva.js"
      );
      const found = aamvaCandidatesFromText(await picture.text()) ?? [];
      return Object.fromEntries(found.map((c) => [c.fieldId, c.value]));
    };
    const onFill = vi.fn();
    render(
      <ScanBarcode typeId={SCANNED_TYPE} onApply={() => {}} onFill={onFill} />,
    );
    pick();
    expect(
      await screen.findByText(
        "Filled 5 fields from the barcode. Check them before you save.",
      ),
    ).toBeTruthy();
    expect(onFill).toHaveBeenCalledWith({
      licenseNumber: "T12345678",
      issuingCountry: "US",
      issuingRegion: "VA",
      fullName: { first: "JANE", last: "PUBLIC" },
      dateOfBirth: "1990-02-01",
    });
  });

  it("leaves the draft alone when the picture holds no licence barcode", async () => {
    scanBarcodeSeams.read = async () => null;
    const onFill = vi.fn();
    render(
      <ScanBarcode typeId={SCANNED_TYPE} onApply={() => {}} onFill={onFill} />,
    );
    pick();
    expect(await screen.findByText(/No licence barcode found/)).toBeTruthy();
    expect(onFill).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toMatch(/closer, sharper/);
  });
});
