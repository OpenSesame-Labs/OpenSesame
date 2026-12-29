/** @vitest-environment jsdom */
import { resolveGuideTargetElement } from "@opensesame/app-core/tutorial/registry/targets.js";
import {
  createItem,
  passwordMethod,
  pepperBinding,
  sealWithPepper,
} from "@opensesame/vault-core";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { makeAccount } from "./account.test-support.js";
import { switchGenerator } from "./account-secrets.js";
import {
  block,
  input,
  installEditorHarness,
  open,
  passwordOf,
  saveItem,
  saved,
  showOptions,
  vault,
} from "./item-editor-render.test-support.js";

describe("account editor: pepper (ADR 0174)", () => {
  installEditorHarness();

  it("only exposes the pepper guide target while password options are open", async () => {
    open("/vault/new/account");
    const password = block("Password");
    const options = password.getByRole("button", { name: "Password options" });
    expect(resolveGuideTargetElement("editor.pepper-options")).toBeNull();
    await showOptions(password);
    const target = resolveGuideTargetElement("editor.pepper-options");
    expect(
      target?.contains(
        password.getByLabelText("Type part of the password yourself"),
      ),
    ).toBe(true);
    expect(
      target?.contains(password.getByLabelText("Where to type your part")),
    ).toBe(true);
    await userEvent.click(options);
    expect(resolveGuideTargetElement("editor.pepper-options")).toBeNull();
  });

  it("has Type part of the password yourself on at the end by default, never asks for one, and draws where it goes only while it is on", async () => {
    open("/vault/new/account");
    const password = block("Password");
    await showOptions(password);
    expect(
      password.getByLabelText<HTMLInputElement>(
        "Type part of the password yourself",
      ).checked,
    ).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByLabelText("Pepper")).toBeNull();
    const at = password.getByLabelText<HTMLInputElement>(
      "Where to type your part",
    );
    expect(at.getAttribute("placeholder")).toBe("end");
    expect(at.value).toBe("");
    await userEvent.click(
      password.getByLabelText("Type part of the password yourself"),
    );
    expect(password.queryByLabelText("Where to type your part")).toBeNull();
    await userEvent.click(
      password.getByLabelText("Type part of the password yourself"),
    );
    expect(password.getByLabelText("Where to type your part")).toBeTruthy();
  });

  it("keeps the options behind a key on the password's line, closed, with the generator and the pepper inside", async () => {
    const { container } = open("/vault/new/account");
    const password = block("Password");
    const key = password.getByRole("button", { name: "Password options" });
    expect(key.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector("details")).toBeNull();
    expect(password.queryByLabelText("Password generator")).toBeNull();
    expect(
      password.queryByLabelText("Type part of the password yourself"),
    ).toBeNull();
    // One line: the password, its keys and the remove ×, in one row.
    const line = key.closest(".editor__uri");
    expect(line?.contains(input("Password"))).toBe(true);
    expect(
      line?.contains(password.getByRole("button", { name: "Remove password" })),
    ).toBe(true);
    await userEvent.click(key);
    expect(key.getAttribute("aria-expanded")).toBe("true");
    expect(password.getByLabelText("Password generator")).toBeTruthy();
    expect(
      password.getByLabelText("Type part of the password yourself"),
    ).toBeTruthy();
    await userEvent.click(key);
    expect(password.queryByLabelText("Password generator")).toBeNull();
  });

  it("saves the password and where the pepper goes, and never a pepper or a seal", async () => {
    open("/vault/new/account");
    const password = block("Password");
    await showOptions(password);
    await userEvent.click(
      password.getByRole("button", { name: "Show password" }),
    );
    const shown = input("Password").value;
    expect(shown.length).toBeGreaterThan(8);
    await userEvent.type(
      password.getByLabelText("Where to type your part"),
      "-3",
    );
    await userEvent.click(screen.getByRole("button", { name: "Save item" }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    const method = passwordOf(saved());
    expect(method).toMatchObject({ pepper: true, pepperAt: "-3" });
    expect(method.sealed).toBeUndefined();
    // A new password is algorithmic: what is kept is its root, not what it computed.
    expect(method.generator.id).toBe("derived");
    expect(method.secret).not.toBe(shown);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("allows a pepper to replace the whole password outside a tutorial", async () => {
    open("/vault/new/account");
    const password = block("Password");
    await showOptions(password);
    await userEvent.type(
      password.getByLabelText("Where to type your part"),
      "0:",
    );
    await userEvent.click(screen.getByRole("button", { name: "Save item" }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    expect(passwordOf(saved()).pepperAt).toBe("0:");
  });

  it("takes a Python-style position, and marks one that is not, keeping the last good one", async () => {
    open("/vault/new/account");
    const password = block("Password");
    await showOptions(password);
    const at = password.getByLabelText("Where to type your part");
    await userEvent.type(at, "2:5");
    expect(password.queryByRole("img")).toBeNull();
    await userEvent.clear(at);
    await userEvent.type(at, "middle");
    expect(
      password.getByRole("img", {
        name: "Not a position: try end, 3, -2 or 2:5",
      }),
    ).toBeTruthy();
    await userEvent.clear(at);
    await userEvent.type(at, "-2");
    expect(password.queryByRole("img")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Save item" }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    expect(passwordOf(saved()).pepperAt).toBe("-2");
  });

  it("keeps where a pepper goes through an edit and forgets it when the pepper is turned off", async () => {
    const account = makeAccount({ id: "itm_1", password: "old-password" });
    const method = passwordMethod(account);
    if (!method) throw new Error("fixture");
    vault.current = {
      items: [
        { ...account, methods: [{ ...method, pepper: true, pepperAt: "4" }] },
      ],
      folders: [],
    };
    open("/vault/itm_1/edit");
    const password = block("Password");
    await showOptions(password);
    expect(
      password.getByLabelText<HTMLInputElement>("Where to type your part")
        .value,
    ).toBe("4");
    await userEvent.click(
      password.getByLabelText("Type part of the password yourself"),
    );
    await userEvent.click(screen.getByRole("button", { name: "Save item" }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    const next = passwordOf(saved());
    expect(next.pepper).toBe(false);
    expect(next.pepperAt).toBeUndefined();
    expect(next.secret).toBe("old-password");
  });

  it("converts a password an earlier pepper sealed, in the editor, and then edits it as a stored one", async () => {
    const account = makeAccount({ id: "itm_1", password: "old-password" });
    const method = passwordMethod(account);
    if (!method) throw new Error("fixture");
    vault.current = {
      items: [
        {
          ...account,
          methods: [
            {
              ...method,
              pepper: true,
              secret: "",
              sealed: await sealWithPepper(
                "old-password",
                "right",
                pepperBinding(account.id, method.id),
              ),
            },
          ],
        },
      ],
      folders: [],
    };
    open("/vault/itm_1/edit");
    const password = block("Password");
    expect(
      password.queryByLabelText("Type part of the password yourself"),
    ).toBeNull();
    await userEvent.click(
      password.getByRole("button", { name: "Convert password" }),
    );
    await userEvent.type(
      await screen.findByLabelText("Original secret part"),
      "right{Enter}",
    );
    // Converted, it is an ordinary password line, with its options behind its key.
    await password.findByRole("button", { name: "Password options" });
    await showOptions(password);
    expect(
      await password.findByLabelText("Type part of the password yourself"),
    ).toBeTruthy();
    expect(input("Password").value).toBe("old-password");
    await userEvent.click(screen.getByRole("button", { name: "Save item" }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    const next = passwordOf(saved());
    expect(next).toMatchObject({ pepper: false, secret: "old-password" });
    expect(next.sealed).toBeUndefined();
  }, 20_000);
});

describe("generating a password for a saved account", () => {
  installEditorHarness();

  it.each([true, false])(
    "generates locally with a website (guest: %s)",
    async (guest) => {
      const item = createItem("account", "Webmail");
      item.id = "itm_1";
      item.uris = [
        { id: "site", uri: "https://example.test", match: "domain" },
      ];
      const initial = item.methods[0];
      if (initial?.type !== "password")
        throw new Error("missing password method");
      item.methods = [switchGenerator(initial, "rules")];
      vault.current = { items: [item], folders: [], guest };
      open("/vault/itm_1/edit");
      const password = input("Password");
      const before = password.value;
      await userEvent.click(
        screen.getByRole("button", { name: "Generate another password" }),
      );
      await waitFor(() => expect(password.value).not.toBe(before));
      expect(password.value).not.toBe("");
      expect(saveItem).not.toHaveBeenCalled();
      await userEvent.click(screen.getByRole("button", { name: "Save item" }));
      await waitFor(() => expect(saveItem).toHaveBeenCalled());
      expect(passwordOf(saved()).secret).toBe(password.value);
    },
  );
});
