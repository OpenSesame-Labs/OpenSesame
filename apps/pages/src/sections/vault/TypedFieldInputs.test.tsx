import { COUNTRIES } from "@opensesame/app-core/lib/vault/countries.js";
import { fieldFormatterFor } from "@opensesame/app-core/lib/vault/field-formatters/index.js";
import { itemTypeRegistry, newValues } from "@opensesame/vault-core";
import type { FieldValue, FieldValues } from "@opensesame/vault-item-types";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
/** @vitest-environment jsdom */
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { displayMaxLength } from "./formatted-field.js";
import { TypedFieldInputs, TypedFieldRows } from "./TypedFields.js";

/**
 * Formatters constrain what a typed field accepts and how it is shown.
 * Nothing here reports a format error; saving checks that later.
 */

function EditorHarness({
  typeId,
  initial,
}: {
  typeId: string;
  initial?: FieldValues;
}) {
  const definition = itemTypeRegistry().get(typeId);
  if (!definition) throw new Error(`${typeId} is not installed`);
  const [values, setValues] = useState<FieldValues>(() => ({
    ...newValues(definition),
    ...initial,
  }));
  return (
    <>
      <TypedFieldInputs
        definition={definition}
        typeId={typeId}
        itemName="Item"
        values={values}
        onChange={(id: string, value: FieldValue) =>
          setValues((current) => ({ ...current, [id]: value }))
        }
      />
      <pre data-testid="stored">{JSON.stringify(values)}</pre>
    </>
  );
}

function stored(): FieldValues {
  const text = screen.getByTestId("stored").textContent;
  if (!text) throw new Error("missing stored values");
  return JSON.parse(text) as FieldValues;
}

afterEach(() => {
  cleanup();
});

describe("typed field formatters", () => {
  it("groups a bank-account IBAN and stores it without spaces", () => {
    render(<EditorHarness typeId="bank-account" />);
    fireEvent.click(screen.getByRole("button", { name: "Add iban" }));
    const input = screen.getByLabelText("IBAN");
    expect(input.getAttribute("autocapitalize")).toBe("characters");
    expect(input.getAttribute("inputmode")).toBe("text");
    expect(input.getAttribute("enterkeyhint")).toBe("next");
    fireEvent.change(input, {
      target: { value: "gb82 west 1234 5698 7654 32" },
    });
    expect(screen.getByLabelText<HTMLInputElement>("IBAN").value).toBe(
      "GB82 WEST 1234 5698 7654 32",
    );
    expect(stored().iban).toBe("GB82WEST12345698765432");
    expect(screen.queryByText(/check digits/i)).toBeNull();
  });

  it("puts the caret after an IBAN group separator", () => {
    render(<EditorHarness typeId="bank-account" />);
    fireEvent.click(screen.getByRole("button", { name: "Add iban" }));
    const input = screen.getByLabelText<HTMLInputElement>("IBAN");
    fireEvent.change(input, {
      target: { value: "gb82", selectionStart: 4, selectionEnd: 4 },
    });
    expect(input.value).toBe("GB82 ");
    expect(input.selectionStart).toBe(5);
    expect(stored().iban).toBe("GB82");
  });

  it("turns browser autofill off on secret inputs", () => {
    render(<EditorHarness typeId="bank-account" />);
    fireEvent.click(screen.getByRole("button", { name: "Add iban" }));
    const iban = screen.getByLabelText<HTMLInputElement>("IBAN");
    expect(iban.getAttribute("autocomplete")).toBe("off");
    expect(iban.getAttribute("spellcheck")).toBe("false");
    const formatter = fieldFormatterFor("bank-account", "iban");
    const cap = displayMaxLength(34, formatter, undefined);
    expect(cap).toBeGreaterThan(34);
    expect(iban.maxLength).toBeGreaterThan(34);
    expect(iban.maxLength).toBeLessThan(80);

    cleanup();
    render(<EditorHarness typeId="crypto-wallet" />);
    fireEvent.click(
      screen.getByRole("button", { name: "Add recovery phrase" }),
    );
    const phrase = screen.getByLabelText("Recovery phrase");
    expect(phrase.tagName).toBe("TEXTAREA");
    expect(phrase.getAttribute("autocomplete")).toBe("off");
    expect(phrase.getAttribute("spellcheck")).toBe("false");

    cleanup();
    render(<EditorHarness typeId="ssh-key" />);
    fireEvent.click(screen.getByRole("button", { name: "Add key pair" }));
    const secret = screen.getByLabelText<HTMLInputElement>("Private key");
    expect(secret.type).toBe("password");
    expect(secret.getAttribute("autocomplete")).toBe("off");
    expect(secret.getAttribute("spellcheck")).toBe("false");
  });

  it("does not let a stale frame move the caret after a same-canonical edit", () => {
    const frames: FrameRequestCallback[] = [];
    const spy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback: FrameRequestCallback) => {
        frames.push(callback);
        return frames.length;
      });
    render(<EditorHarness typeId="bank-account" />);
    fireEvent.click(screen.getByRole("button", { name: "Add iban" }));
    const input = screen.getByLabelText<HTMLInputElement>("IBAN");
    const before = frames.length;
    fireEvent.change(input, {
      target: { value: "gb82west", selectionStart: 8, selectionEnd: 8 },
    });
    const stale = frames[before];
    if (!stale) throw new Error("missing caret frame");
    const shown = screen.getByLabelText<HTMLInputElement>("IBAN");
    expect(shown.value).toBe("GB82 WEST ");
    fireEvent.change(shown, {
      target: { value: "GB82WEST", selectionStart: 4, selectionEnd: 4 },
    });
    expect(shown.selectionStart).toBe(5);
    stale(0);
    expect(shown.selectionStart).toBe(5);
    spy.mockRestore();
  });

  it("asks for the issuing country before the licence number", () => {
    render(<EditorHarness typeId="drivers-license" />);
    const grid = screen.getByText("Licence").closest(".editor__grid");
    if (!(grid instanceof HTMLElement))
      throw new Error("missing licence section");
    const text = grid.textContent ?? "";
    const country = text.indexOf("Issuing country");
    const region = text.indexOf("issuing state or province");
    const number = text.indexOf("licence number");
    expect(country).toBeGreaterThanOrEqual(0);
    expect(region).toBeGreaterThan(country);
    expect(number).toBeGreaterThan(region);
  });

  it("stores an uppercase ISO country code from the select", () => {
    render(
      <EditorHarness
        typeId="drivers-license"
        initial={{ issuingCountry: "United States" }}
      />,
    );
    const select = screen.getByLabelText("Issuing country *");
    expect(select.tagName).toBe("SELECT");
    expect(select).toHaveProperty("value", "US");
    expect(stored().issuingCountry).toBe("US");
    const codes = COUNTRIES.map((country) => country.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes).toHaveLength(249);
    fireEvent.change(select, { target: { value: "GB" } });
    expect(stored().issuingCountry).toBe("GB");
    expect(
      screen.getByRole("option", { name: "United Kingdom" }),
    ).toHaveProperty("value", "GB");
  });

  it("shows a grouped IBAN on the detail row", () => {
    const definition = itemTypeRegistry().get("bank-account");
    if (!definition) throw new Error("bank-account is not installed");
    render(
      <TypedFieldRows
        definition={definition}
        itemName="Current"
        values={{
          ...newValues(definition),
          bank: "West",
          iban: "GB82WEST12345698765432",
        }}
        revealed={new Set(["iban"])}
        toggle={() => undefined}
        copied={null}
        failed={null}
        copy={() => Promise.resolve()}
      />,
    );
    expect(screen.getByText("GB82 WEST 1234 5698 7654 32")).toBeTruthy();
    expect(screen.queryByText("GB82WEST12345698765432")).toBeNull();
  });
});
