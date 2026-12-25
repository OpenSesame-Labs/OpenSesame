import {
  DEFAULT_RULES,
  type PasswordMethod,
  manualPassword,
} from "@opensesame/vault-core";
import { describe, expect, it } from "vitest";
import { makeAccount } from "./account.test-support.js";
import { editorSaveIssue } from "./item-editor-persist.js";

const AT = "2026-08-01T00:00:00.000Z";

function sphinxMethod(id: string): PasswordMethod {
  return {
    id,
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
    changedAt: AT,
  };
}

function sealedMethod(id: string): PasswordMethod {
  return {
    id,
    type: "password",
    generator: { id: "manual" },
    pepper: true,
    secret: "",
    sealed: {
      v: 2,
      kdf: { alg: "PBKDF2-SHA256", saltB64: "AA", iterations: 1 },
      seal: { ivB64: "AA", ctB64: "AA" },
    },
    changedAt: AT,
  };
}

function issueFor(methods: PasswordMethod[]) {
  const account = makeAccount({
    id: "itm_meta",
    name: "Bank",
    username: "ada",
    methods,
  });
  return editorSaveIssue(account, {
    accountNameExplicit: true,
    typedName: "Bank",
  });
}

describe("editorSaveIssue legacy passwords", () => {
  it("allows a metadata save when the canonical password is Sphinx", () => {
    expect(
      issueFor([
        manualPassword("extra-pass", "older-secret", AT),
        sphinxMethod("itm_meta:password"),
      ]),
    ).toBeNull();
  });

  it("allows a metadata save when the canonical password is pepper-sealed", () => {
    expect(
      issueFor([
        manualPassword("extra-pass", "", AT),
        sealedMethod("itm_meta:password"),
      ]),
    ).toBeNull();
  });

  it("still blocks a blank canonical password ahead of an older secret", () => {
    expect(
      issueFor([
        manualPassword("extra-pass", "older-secret", AT),
        manualPassword("itm_meta:password", "", AT),
      ]),
    ).toMatchObject({
      message: "Enter a password or tap generate to make one.",
      focus: "password",
    });
  });

  it("still blocks a blank derived password that has no root", () => {
    const account = makeAccount({
      id: "itm_blank",
      name: "Bank",
      username: "ada",
      password: "",
    });
    account.methods = [
      {
        id: "itm_blank:password",
        type: "password",
        generator: { id: "derived", rules: { ...DEFAULT_RULES }, counter: 0 },
        pepper: true,
        secret: "",
        changedAt: AT,
      },
    ];
    expect(
      editorSaveIssue(account, {
        accountNameExplicit: true,
        typedName: "Bank",
      }),
    ).toMatchObject({ focus: "password" });
  });
});
