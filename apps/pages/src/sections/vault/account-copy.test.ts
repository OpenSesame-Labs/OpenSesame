/** @vitest-environment jsdom */
import {
  type AccountItem,
  type LoginMethod,
  createCredential,
} from "@opensesame/vault-core";
import { act, cleanup, renderHook } from "@testing-library/react";
import { MemoryRouter, useNavigate } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeAccount } from "./account.test-support.js";
import {
  accountSecretToCopy,
  canCopySecret,
  vaultCopyActions,
} from "./account-copy.js";
import { useVaultTip } from "./VaultSetupTip.js";

function withMethods(methods: LoginMethod[]): AccountItem {
  return { ...makeAccount({ id: "itm_c" }), methods };
}

const apiKey: LoginMethod = {
  id: "k",
  type: "api-key",
  key: "ak_1",
  header: "X-Api-Key",
};
const token: LoginMethod = {
  id: "t",
  type: "token",
  token: "tok_1",
  expiresAt: "",
};

describe("copying an account from the list", () => {
  it("gives the password when it has one, whatever else it holds", () => {
    const account = { ...makeAccount({ id: "itm_c", password: "pw-1" }) };
    const both = { ...account, methods: [...account.methods, apiKey, token] };
    expect(accountSecretToCopy(both)).toBe("pw-1");
    expect(canCopySecret(both)).toBe(true);
  });

  it("gives an API key's header line when there is no password", () => {
    expect(accountSecretToCopy(withMethods([apiKey, token]))).toBe(
      "X-Api-Key: ak_1",
    );
    expect(canCopySecret(withMethods([apiKey]))).toBe(true);
  });

  it("gives a bearer line for a token alone", () => {
    expect(accountSecretToCopy(withMethods([token]))).toBe(
      "Authorization: Bearer tok_1",
    );
  });

  it("gives nothing for an account with no value to paste", () => {
    const empty = withMethods([
      { ...apiKey, key: "" },
      { ...token, token: "" },
    ]);
    expect(accountSecretToCopy(empty)).toBeNull();
    expect(canCopySecret(empty)).toBe(false);
    expect(canCopySecret(withMethods([]))).toBe(false);
  });

  it("offers autofill only after copying a whole password successfully", async () => {
    const password = makeAccount({ id: "itm_c", password: "pw-1" }).methods[0];
    if (!password) throw new Error("Missing password");
    const account = withMethods([password, apiKey, token]);
    const offer = vi.fn();
    const copy = vi.fn(async () => "copied" as const);
    const actions = vaultCopyActions(copy, offer);
    const id = `${password.id}:password`;
    await vaultCopyActions(async () => "unavailable", offer).copyCredential(
      account,
      id,
    );
    await actions.copyCredential(account, "k:key");
    await actions.copyCredential(account, "unknown");
    expect(offer).not.toHaveBeenCalled();
    await actions.copyCredential(account, id);
    expect(copy).toHaveBeenLastCalledWith("pw-1");
    expect(offer).toHaveBeenCalledTimes(1);
  });
});

describe("autofill after a password copy from the list", () => {
  it("offers it once for a successful whole password copy", async () => {
    const offer = vi.fn();
    const actions = vaultCopyActions(async () => "copied", offer);
    await actions.copySecret(makeAccount({ password: "saved" }));
    expect(offer).toHaveBeenCalledTimes(1);
  });

  it("handles the keyboard shortcut for a separate password credential", async () => {
    const method = makeAccount({ password: "saved" }).methods[0];
    if (method?.type !== "password") throw new Error("Missing password");
    const offer = vi.fn();
    const actions = vaultCopyActions(async () => "copied", offer);
    await actions.copySecret(
      createCredential({ ...method, pepper: true }, "Partial"),
    );
    expect(offer).not.toHaveBeenCalled();
    await actions.copySecret(createCredential(method, "Whole"));
    expect(offer).toHaveBeenCalledTimes(1);
  });

  it("skips unavailable clipboards, partial passwords, user names and tokens", async () => {
    const offer = vi.fn();
    const actions = vaultCopyActions(async () => "copied", offer);
    const account = makeAccount({ password: "saved" });
    await vaultCopyActions(async () => "unavailable", offer).copySecret(
      account,
    );
    actions.copyUsername(account);
    await actions.copySecret(withMethods([token]));
    const method = account.methods[0];
    if (method?.type !== "password") throw new Error("Missing password");
    const partial = withMethods([{ ...method, pepper: true }]);
    await actions.copySecret(partial);
    await actions.copyCredential(partial, `${method.id}:password`);
    expect(offer).not.toHaveBeenCalled();
  });
});

function mount() {
  return renderHook(() => ({ ...useVaultTip(), navigate: useNavigate() }), {
    wrapper: MemoryRouter,
  }).result;
}

afterEach(cleanup);

describe("suggestions after a vault action", () => {
  it("keeps the current action when an earlier copy finishes late", async () => {
    const result = mount();
    const { offer } = result.current;
    const actions = vaultCopyActions(
      async () => "copied",
      () => offer("copied"),
    );
    const pending = actions.copySecret(makeAccount());
    act(() => {
      void result.current.navigate("/vault/next");
    });
    act(() => result.current.offer("updated"));
    await act(async () => {
      await pending;
    });
    expect(result.current.action).toBe("updated");
  });

  it("does not replay a successful copy on Back or offer after a failed copy", async () => {
    const result = mount();
    const { offer } = result.current;
    const actions = vaultCopyActions(
      async () => "copied",
      () => offer("copied"),
    );
    await act(async () => {
      await actions.copySecret(makeAccount());
    });
    expect(result.current.action).toBe("copied");
    act(() => {
      void result.current.navigate("/vault/next");
    });
    expect(result.current.action).toBeUndefined();
    act(() => {
      void result.current.navigate(-1);
    });
    expect(result.current.action).toBeUndefined();
    const unavailable = vaultCopyActions(
      async () => "unavailable",
      () => result.current.offer("copied"),
    );
    await act(async () => {
      await unavailable.copySecret(makeAccount());
    });
    expect(result.current.action).toBeUndefined();
  });
});
