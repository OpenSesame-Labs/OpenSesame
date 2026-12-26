/** @vitest-environment jsdom */

import { clearNotices, listNotices } from "@opensesame/app-core/lib/notices.js";
import { COUNTRIES } from "@opensesame/app-core/lib/vault/countries.js";
import { fieldFormatterFor } from "@opensesame/app-core/lib/vault/field-formatters/index.js";
import { itemTypeRegistry, newValues } from "@opensesame/vault-core";
import type { FieldValue, FieldValues } from "@opensesame/vault-item-types";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BlobInput } from "./BlobField.js";
import { FormatHint } from "./FormatHint.js";
import { FormatHintMatch } from "./FormatHintMatch.js";
import { displayMaxLength } from "./formatted-field.js";
import { UpdateSecretPanel } from "./SecretUpdate.js";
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
  // SAFETY: the harness renders JSON.stringify of its FieldValues state here.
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

afterEach(cleanup);

const supabase = `sbp_${"a".repeat(40)}`;
const stripe = `sk_test_${"a".repeat(24)}`;

describe("format hints at the editing boundary", () => {
  it("loads the actual issuer recognizer without rendering the credential", async () => {
    const view = render(<FormatHint typeId="api-key" value={supabase} />);
    expect(
      await screen.findByText(
        "Recognised format: Supabase personal access token",
      ),
    ).toBeTruthy();
    expect(view.container.textContent).not.toContain(supabase);
    expect(view.container.querySelector("input")).toBeNull();
  });

  it("uses the current props as edited values change or become empty", async () => {
    const view = render(<FormatHint typeId="secret" value={supabase} />);
    view.rerender(<FormatHint typeId="secret" value="4242424242424242" />);
    expect(
      await screen.findByText("Recognised format: Payment card"),
    ).toBeTruthy();
    expect(screen.queryByText(/Supabase/u)).toBeNull();
    view.rerender(<FormatHint typeId="secret" value="" />);
    await waitFor(() => expect(view.container.textContent).toBe(""));
  });

  it.each([
    ["password", supabase, null],
    ["secret", "a secret with no issuer shape", null],
    ["secret", "person@example.test", null],
    ["email-account", "person@example.test", "Email address"],
    ["gift-card", "4242424242424242", "Gift-card number"],
    ["secret", stripe, "Stripe secret key"],
  ] as const)(
    "preserves exact/fallback recognition for %s",
    (typeId, value, label) => {
      const view = render(<FormatHintMatch typeId={typeId} value={value} />);
      expect(view.container.textContent).toBe(
        label === null ? "" : `Recognised format: ${label}`,
      );
      expect(view.container.textContent).not.toContain(value);
    },
  );

  it("keeps blank editor fields empty", () => {
    const view = render(<FormatHint value="   " />);
    expect(view.container.textContent).toBe("");
  });
});

afterEach(() => {
  cleanup();
  clearNotices();
});

describe("BlobInput", () => {
  it("says so when this browser has no private file store", () => {
    const { container } = render(
      <BlobInput id="bytes" value="" onChange={() => undefined} />,
    );
    const picker = container.querySelector("input[type='file']");
    if (!(picker instanceof HTMLInputElement)) throw new Error("no picker");
    fireEvent.change(picker, {
      target: { files: [new File(["x"], "x.txt")] },
    });
    // The failure is a mark on the field and a notice in the tray, never
    // an alert drawn in the page.
    expect(
      screen.getByRole("img", { name: /cannot store file attachments/ }),
    ).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      listNotices().some(
        (notice) =>
          notice.id === "file-field:bytes" &&
          notice.body.includes("cannot store file attachments"),
      ),
    ).toBe(true);
  });

  it("offers Choose file and keeps the picker out of tab order", () => {
    const { container } = render(
      <BlobInput id="bytes" value="" onChange={() => undefined} />,
    );
    expect(screen.getByRole("button", { name: "Choose file" })).toBeTruthy();
    // An empty field says what it is waiting for beside its key.
    expect(screen.getByText("No file chosen")).toBeTruthy();
    const picker = container.querySelector("input[type='file']");
    expect(picker).toBeInstanceOf(HTMLInputElement);
    expect(picker?.hasAttribute("tabindex")).toBe(false);
    expect(picker?.hasAttribute("hidden")).toBe(true);
  });
});

afterEach(() => {
  cleanup();
  clearNotices();
});

const refusing = (message: string) => async () => {
  throw new Error(message);
};

describe("UpdateSecretPanel", () => {
  it("keeps two items' refusals apart: the notice is keyed by item", async () => {
    const view = render(
      <UpdateSecretPanel
        itemId="item-a"
        label="password"
        onUpdate={refusing("First was refused.")}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    fireEvent.click(screen.getByRole("button", { name: "Save new value" }));
    await waitFor(() =>
      expect(listNotices().map((notice) => notice.id)).toEqual([
        "vault:secret-update:item-a:password",
      ]),
    );

    // Another item's panel takes the screen; the first notice outlives it.
    view.unmount();
    render(
      <UpdateSecretPanel
        itemId="item-b"
        label="password"
        onUpdate={refusing("Second was refused.")}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    fireEvent.click(screen.getByRole("button", { name: "Save new value" }));
    await waitFor(() => expect(listNotices()).toHaveLength(2));
    expect(
      listNotices()
        .map((notice) => `${notice.id} ${notice.body}`)
        .sort(),
    ).toEqual([
      "vault:secret-update:item-a:password First was refused.",
      "vault:secret-update:item-b:password Second was refused.",
    ]);
  });
});
