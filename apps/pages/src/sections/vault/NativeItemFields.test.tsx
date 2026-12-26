/** @vitest-environment jsdom */
import { type CardItem, createItem } from "@opensesame/vault-core";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { NativeItemFields } from "./NativeItemFields.js";

afterEach(() => cleanup());

const VISA = "4111111111111111";
const MASTERCARD = "5555555555554444";

function CardHarness({
  brand = "",
  number = "",
  scanBrand,
}: {
  brand?: string;
  number?: string;
  scanBrand: string | null;
}) {
  const [draft, setDraft] = useState<CardItem>(() => ({
    ...createItem("card", "Card"),
    brand,
    number,
  }));
  return (
    <>
      <button
        type="button"
        onClick={() =>
          setDraft((current) =>
            scanBrand === null ? current : { ...current, brand: scanBrand },
          )
        }
      >
        Apply scanned brand
      </button>
      <NativeItemFields
        draft={draft}
        onChange={(changes) =>
          setDraft((current) => ({ ...current, ...changes }) as CardItem)
        }
      />
    </>
  );
}

async function replaceNumber(digits: string): Promise<void> {
  const number = screen.getByLabelText(/^Number$/i);
  await userEvent.clear(number);
  await userEvent.type(number, digits);
}

describe("CardEditor brand lock", () => {
  it("keeps a typed brand when the number changes", async () => {
    render(<CardHarness scanBrand={null} />);
    await userEvent.type(screen.getByLabelText("Brand"), "Credit union");
    await replaceNumber(VISA);
    expect(screen.getByLabelText("Brand")).toHaveProperty(
      "value",
      "Credit union",
    );
  });

  it("drops the lock when a scan clears the brand", async () => {
    render(<CardHarness brand="Credit union" number={VISA} scanBrand="" />);
    await userEvent.click(
      screen.getByRole("button", { name: "Apply scanned brand" }),
    );
    expect(screen.getByLabelText("Brand")).toHaveProperty("value", "");
    await replaceNumber(MASTERCARD);
    expect(screen.getByLabelText("Brand")).toHaveProperty(
      "value",
      "Mastercard",
    );
  });

  it("drops the lock when a scan sets the detected brand", async () => {
    render(<CardHarness brand="Credit union" number={VISA} scanBrand="Visa" />);
    await userEvent.click(
      screen.getByRole("button", { name: "Apply scanned brand" }),
    );
    await replaceNumber(MASTERCARD);
    expect(screen.getByLabelText("Brand")).toHaveProperty(
      "value",
      "Mastercard",
    );
  });

  it("locks a scanned brand the number would not detect", async () => {
    render(<CardHarness brand="" number={VISA} scanBrand="Store card" />);
    await userEvent.click(
      screen.getByRole("button", { name: "Apply scanned brand" }),
    );
    await replaceNumber(MASTERCARD);
    expect(screen.getByLabelText("Brand")).toHaveProperty(
      "value",
      "Store card",
    );
  });
});
