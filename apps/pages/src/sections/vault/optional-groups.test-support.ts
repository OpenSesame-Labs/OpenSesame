import {
  type AccountItem,
  type CardItem,
  type NoteItem,
  type VaultItem,
  createItem,
} from "@opensesame/vault-core";
import { screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { makeAccount } from "./account.test-support.js";

export function checkGroupContents(container: HTMLElement) {
  // Check every fixture after rendering. A child component can return null
  // even when its parent contains apparently populated JSX.
  for (const group of container.querySelectorAll("section.detail__group")) {
    const content = group.querySelectorAll(
      ":scope > :not(.detail__grouphead, [hidden])",
    );
    expect(
      content.length,
      group.querySelector("h2")?.textContent,
    ).toBeGreaterThan(0);
    if (content.length === 1) {
      expect(content[0]?.matches("a[href$='/edit']")).toBe(false);
    }
  }
}

export function checkOptionalGroups(show: (item: VaultItem) => void) {
  it("shows all domains and omits credentials for a blank account", () => {
    const item: AccountItem = {
      ...makeAccount(),
      username: "",
      methods: [],
      uris: [{ id: "blank", uri: "", match: "domain" }],
    };
    show(item);
    expect(screen.getByText("All domains")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Credentials" })).toBeNull();
    expect(screen.getByRole("link", { name: "Edit" })).toBeTruthy();
  });

  it("omits the card group when none of the fields is filled", () => {
    const card: CardItem = {
      ...createItem("card", "Blank"),
      cardholder: "",
      brand: "",
      number: "",
      expMonth: "",
      expYear: "",
      code: "",
    };
    show(card);
    expect(screen.queryByRole("heading", { name: "Card" })).toBeNull();
  });

  it("omits certificate details and material until there is something to inspect", () => {
    const item = {
      ...createItem("certificate", "Blank"),
      commonName: "",
      dnsNames: "",
      ipAddrs: "",
    };
    show(item);
    expect(
      screen.queryByRole("heading", { name: /Dev certificate|Material/ }),
    ).toBeNull();
  });

  it.each(["", "kept"])(
    "shows custom fields only for saved values (%s)",
    (value) => {
      const item = makeAccount();
      item.fields = [{ id: "x", name: "Extra", value, hidden: false }];
      show(item);
      expect(
        Boolean(screen.queryByRole("heading", { name: "Custom fields" })),
      ).toBe(Boolean(value));
      if (value) expect(screen.getByText(value)).toBeTruthy();
    },
  );

  it("omits an empty note group", () => {
    const note: NoteItem = {
      ...createItem("note", "Scratch"),
      notes: "",
    };
    show(note);
    expect(screen.queryByRole("heading", { name: "Note" })).toBeNull();
  });
}
