/** @vitest-environment jsdom */
import {
  dismissNotice,
  listNotices,
} from "@opensesame/app-core/lib/notices.js";
import {
  DEFAULT_RULES,
  type PasswordMethod,
  createCredential,
  createItem,
  itemTypeRegistry,
  manualPassword,
} from "@opensesame/vault-core";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ScanFillPreviewSheet } from "./ScanFillPreviewSheet.js";
import {
  type ScanFillPreviewRow,
  applyScanFill,
  clearScanRetiredPasswords,
  scanRetiredPasswords,
  shapeScanFields,
} from "./use-scan-fill.js";

afterEach(() => cleanup());

const usernameRow: ScanFillPreviewRow = {
  fieldId: "username",
  label: "Username",
  kind: "text",
  value: "ada",
  confidence: "high",
  multiline: false,
};

describe("ScanFillPreviewSheet", () => {
  it("applies an edited field and leaves the draft alone on cancel", async () => {
    const onApply = vi.fn();
    const onCancel = vi.fn();
    const { rerender } = render(
      <ScanFillPreviewSheet
        rows={[usernameRow]}
        onApply={onApply}
        onCancel={onCancel}
      />,
    );
    const input = screen.getByLabelText("Username");
    await userEvent.clear(input);
    await userEvent.type(input, "grace");
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(onApply).toHaveBeenCalledWith([
      { fieldId: "username", value: "grace" },
    ]);

    onApply.mockClear();
    rerender(
      <ScanFillPreviewSheet
        rows={[usernameRow]}
        onApply={onApply}
        onCancel={onCancel}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onApply).not.toHaveBeenCalled();
  });

  it("marks a low-confidence field and still leaves it editable", () => {
    render(
      <ScanFillPreviewSheet
        rows={[{ ...usernameRow, confidence: "low" }]}
        onApply={() => {}}
        onCancel={() => {}}
      />,
    );
    const field = document.querySelector(".scan-fill__field--low");
    expect(field).toBeTruthy();
    const input = screen.getByLabelText("Username");
    expect(field?.contains(input)).toBe(true);
    expect(input.hasAttribute("readonly")).toBe(false);
    expect(screen.getByText("Low confidence")).toBeTruthy();
    expect(input.getAttribute("aria-describedby")).toBe(
      "scan-fill-username-confidence",
    );
  });
});

describe("shapeScanFields", () => {
  it("splits a scanned passport name into the person-name record", () => {
    // mapMrzFields already reorders surname-first MRZ storage into given
    // name then surname (`SPECIMEN<<TEST` → `TEST SPECIMEN`).
    const passport = itemTypeRegistry().get("passport");
    if (passport === undefined) throw new Error("passport is not installed");
    expect(
      shapeScanFields(passport, [
        { fieldId: "fullName", value: "TEST SPECIMEN" },
        { fieldId: "documentNumber", value: "FHAZDM5DW" },
      ]),
    ).toEqual([
      {
        fieldId: "fullName",
        value: { first: "TEST", last: "SPECIMEN" },
      },
      { fieldId: "documentNumber", value: "FHAZDM5DW" },
    ]);
    expect(
      shapeScanFields(passport, [
        { fieldId: "fullName", value: "ANNA MARIA DE LA CRUZ" },
      ]),
    ).toEqual([
      {
        fieldId: "fullName",
        value: { first: "ANNA", middle: "MARIA", last: "DE LA CRUZ" },
      },
    ]);
  });
});

describe("applyScanFill", () => {
  it("writes a username onto an account and digits onto a card", () => {
    const account = applyScanFill(createItem("account", "Mail"), [
      { fieldId: "username", value: "ada@example.com" },
    ]);
    expect(account.kind).toBe("account");
    if (account.kind !== "account") return;
    expect(account.username).toBe("ada@example.com");
    expect(account.name).toBe("Mail");
    const named = applyScanFill(account, [{ fieldId: "name", value: "Ada" }]);
    expect(named.name).toBe("Ada");

    const card = applyScanFill(createItem("card", "Visa"), [
      { fieldId: "number", value: "4111 1111 1111 1111" },
      { fieldId: "expMonth", value: "12/" },
      { fieldId: "code", value: "12ab" },
      { fieldId: "cardholder", value: "Ada Lovelace" },
    ]);
    expect(card.kind).toBe("card");
    if (card.kind !== "card") return;
    expect(card.number).toBe("4111111111111111");
    expect(card.expMonth).toBe("12");
    expect(card.code).toBe("12");
    expect(card.cardholder).toBe("Ada Lovelace");
    expect(card.brand).toBe("");
  });

  it("writes a password, websites, and a secret, and reports a field it cannot place", () => {
    const account = applyScanFill(createItem("account", "Mail"), [
      { fieldId: "password", value: "from-scan" },
      { fieldId: "websites", value: "https://www.Example.com/login" },
    ]);
    expect(account.kind).toBe("account");
    if (account.kind !== "account") return;
    const password = account.methods.find(
      (method) => method.type === "password",
    );
    expect(password && "secret" in password ? password.secret : "").toBe(
      "from-scan",
    );
    expect(password && "pepper" in password ? password.pepper : true).toBe(
      false,
    );
    expect(account.uris.map((entry) => entry.uri)).toEqual([
      "https://example.com/login",
    ]);

    const secret = applyScanFill(createItem("secret", "Token"), [
      { fieldId: "value", value: "abcd" },
    ]);
    expect(secret.kind).toBe("secret");
    if (secret.kind === "secret") expect(secret.value).toBe("abcd");

    const credential = createCredential(
      manualPassword("cred-1", "", "2026-01-01T00:00:00.000Z"),
      "Password",
    );
    const filled = applyScanFill(credential, [
      { fieldId: "password", value: "key" },
    ]);
    expect(filled.kind).toBe("credential");
    if (filled.kind === "credential" && filled.method.type === "password") {
      expect(filled.method.secret).toBe("key");
    }

    const note = createItem("note", "N");
    note.fields = [{ id: "f1", name: "Badge", value: "", hidden: true }];
    const badged = applyScanFill(note, [{ fieldId: "Badge", value: "42" }]);
    expect(badged.fields[0]?.value).toBe("42");

    const skipped = applyScanFill(createItem("note", "N"), [
      { fieldId: "not-a-field", value: "left behind" },
    ]);
    expect(
      listNotices().some((notice) => notice.body.includes("not-a-field")),
    ).toBe(true);
    dismissNotice(`vault:scan-fill:${skipped.id}`);
    applyScanFill(skipped, [{ fieldId: "not-a-field", value: "  " }]);
    expect(
      listNotices().some((notice) => notice.body.includes("not-a-field")),
    ).toBe(false);
  });

  it("does not apply an empty password, secret, or credential", () => {
    const account = applyScanFill(createItem("account", "Mail"), [
      { fieldId: "password", value: "kept" },
    ]);
    const wiped = applyScanFill(account, [
      { fieldId: "password", value: "   " },
    ]);
    expect(wiped).toBe(account);
    if (wiped.kind === "account") {
      const password = wiped.methods.find(
        (method) => method.type === "password",
      );
      expect(password && "secret" in password ? password.secret : "").toBe(
        "kept",
      );
    }

    const secret = applyScanFill(createItem("secret", "Token"), [
      { fieldId: "value", value: "abcd" },
    ]);
    const blankSecret = applyScanFill(secret, [
      { fieldId: "value", value: "" },
    ]);
    expect(blankSecret).toBe(secret);
    if (blankSecret.kind === "secret") expect(blankSecret.value).toBe("abcd");

    const credential = createCredential(
      manualPassword("cred-1", "kept", "2026-01-01T00:00:00.000Z"),
      "Password",
    );
    const blankCredential = applyScanFill(credential, [
      { fieldId: "password", value: "" },
    ]);
    expect(blankCredential).toBe(credential);

    const card = applyScanFill(createItem("card", "Visa"), [
      { fieldId: "code", value: "123" },
    ]);
    const blankCode = applyScanFill(card, [{ fieldId: "code", value: "ab" }]);
    expect(blankCode).toBe(card);
    if (blankCode.kind === "card") expect(blankCode.code).toBe("123");
  });

  it("does not touch a sealed, legacy, or peppered password a scan cannot read", () => {
    const at = "2026-01-01T00:00:00.000Z";
    const sealed: PasswordMethod = {
      id: "sealed-1",
      type: "password",
      generator: { id: "manual" },
      pepper: false,
      secret: "",
      sealed: {
        v: 2,
        kdf: { alg: "PBKDF2-SHA256", saltB64: "AA", iterations: 1 },
        seal: { ivB64: "AA", ctB64: "AA" },
      },
      changedAt: at,
    };
    const sphinx: PasswordMethod = {
      id: "sphinx-1",
      type: "password",
      generator: {
        id: "sphinx",
        rules: { ...DEFAULT_RULES },
        realm: "bank.example",
        counter: 0,
        oprfKeyB64: "AAAA",
      },
      pepper: true,
      secret: "",
      changedAt: at,
    };
    const peppered = {
      ...manualPassword("pep-1", "stored-part", at),
      pepper: true,
    };
    const account = createItem("account", "Mail");
    if (account.kind !== "account") throw new Error("fixture");
    account.methods = [sealed, sphinx, peppered];

    clearScanRetiredPasswords(account.id);
    const filled = applyScanFill(account, [
      { fieldId: "password", value: "from-scan" },
    ]);
    // Nothing the scan cannot read back is replaced or retired; the write
    // lands as a new canonical method beside them.
    expect(filled).not.toBe(account);
    if (filled.kind !== "account") throw new Error("fixture");
    expect(filled.methods).toHaveLength(4);
    expect(filled.methods.filter((method) => method.id === "sealed-1")).toEqual([
      sealed,
    ]);
    expect(filled.methods.filter((method) => method.id === "sphinx-1")).toEqual([
      sphinx,
    ]);
    expect(filled.methods.filter((method) => method.id === "pep-1")).toEqual([
      peppered,
    ]);
    const canonical = filled.methods.find(
      (method) => method.id === `${account.id}:password`,
    );
    expect(canonical && "secret" in canonical ? canonical.secret : "").toBe(
      "from-scan",
    );
    expect(scanRetiredPasswords(account.id)).toBeUndefined();
    clearScanRetiredPasswords(account.id);
  });

  it("does not clear notes, typed fields, websites, or custom secrets with a blank scan", () => {
    const note = createItem("note", "N");
    note.notes = "keep";
    const blankNotes = applyScanFill(note, [
      { fieldId: "notes", value: "   " },
    ]);
    expect(blankNotes).toBe(note);
    expect(blankNotes.notes).toBe("keep");

    const typed = {
      ...createItem("note", "Passport"),
      kind: "typed" as const,
      typeId: "passport",
      values: { documentNumber: "X123" },
    };
    const blankTyped = applyScanFill(typed, [
      { fieldId: "documentNumber", value: "  " },
    ]);
    expect(blankTyped).toBe(typed);
    if (blankTyped.kind === "typed") {
      expect(blankTyped.values.documentNumber).toBe("X123");
    }

    const account = createItem("account", "Mail");
    if (account.kind !== "account") throw new Error("fixture");
    const withSite = applyScanFill(account, [
      { fieldId: "websites", value: "https://example.com/login" },
    ]);
    const blankSites = applyScanFill(withSite, [
      { fieldId: "websites", value: " \n " },
    ]);
    expect(blankSites).toBe(withSite);
    if (blankSites.kind === "account") expect(blankSites.uris).toHaveLength(1);

    const custom = createItem("note", "N");
    custom.fields = [{ id: "f1", name: "Badge", value: "secret", hidden: true }];
    const blankCustom = applyScanFill(custom, [
      { fieldId: "Badge", value: "" },
    ]);
    expect(blankCustom).toBe(custom);
    expect(blankCustom.fields[0]?.value).toBe("secret");
  });

  it("archives a password a scan replaces", () => {
    const account = createItem("account", "Mail");
    if (account.kind !== "account") throw new Error("fixture");
    const when = account.updatedAt;
    account.methods = [
      manualPassword(`${account.id}:password`, "typed-secret", when),
      manualPassword("other", "other-secret", when),
    ];
    clearScanRetiredPasswords(account.id);
    const replaced = applyScanFill(account, [
      { fieldId: "password", value: "scanned" },
    ]);
    expect(scanRetiredPasswords(account.id)).toEqual([
      { methodId: `${account.id}:password`, password: "typed-secret" },
      { methodId: "other", password: "other-secret" },
    ]);
    if (replaced.kind === "account") {
      const live = replaced.methods.filter(
        (method) => method.type === "password",
      );
      expect(live).toHaveLength(1);
      const method = live[0];
      expect(method && "secret" in method ? method.secret : "").toBe(
        "scanned",
      );
    }
    clearScanRetiredPasswords(account.id);
    const same = applyScanFill(account, [
      { fieldId: "password", value: "typed-secret" },
    ]);
    // The live password matches, so it is not archived. The other readable
    // method is dropped by the replace and must still be archived.
    expect(scanRetiredPasswords(account.id)).toEqual([
      { methodId: "other", password: "other-secret" },
    ]);
    if (same.kind === "account") {
      const live = same.methods.find((method) => method.type === "password");
      expect(live && "secret" in live ? live.secret : "").toBe("typed-secret");
    }
  });
});
