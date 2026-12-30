import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CLI_AUTHORIZE_LOAD_BLOCKED,
  CLI_AUTHORIZE_LOAD_UNREADABLE,
  CLI_AUTHORIZE_PASSKEY_MISSING,
  CLI_AUTHORIZE_PASSKEY_NAME,
  CLI_AUTHORIZE_PASSKEY_UNSUPPORTED,
  cliAuthorizeRespondMessage,
} from "./cli-authorize-messages.js";
import {
  cliAuthorizeMintSeams,
  mintCliAuthorizePinProof,
} from "./cli-authorize-mint-proof.js";

describe("CLI authorize copy", () => {
  it("says pairing is optional, needs a passkey on your own deployment, and is blocked here", () => {
    expect(CLI_AUTHORIZE_LOAD_BLOCKED).toMatch(/optional/i);
    expect(CLI_AUTHORIZE_LOAD_BLOCKED).toMatch(/own installation/i);
    expect(CLI_AUTHORIZE_LOAD_BLOCKED).toMatch(/passkey/i);
    expect(CLI_AUTHORIZE_LOAD_BLOCKED).toMatch(/blocked on this site/i);
    expect(CLI_AUTHORIZE_LOAD_UNREADABLE).toBe(
      "Couldn't check for CLI requests.",
    );
    expect(CLI_AUTHORIZE_PASSKEY_NAME).toBe("Authorize with passkey");
    for (const sentence of [
      CLI_AUTHORIZE_LOAD_BLOCKED,
      CLI_AUTHORIZE_PASSKEY_MISSING,
      CLI_AUTHORIZE_PASSKEY_UNSUPPORTED,
    ]) {
      expect(sentence).not.toMatch(/localhost|127\.0\.0\.1|daemon|host/i);
    }
    expect(cliAuthorizeRespondMessage("wrongSession")).not.toBe(
      cliAuthorizeRespondMessage("expired"),
    );
  });
});

describe("CLI PIN approval", () => {
  const seams = { ...cliAuthorizeMintSeams };
  afterEach(() => {
    Object.assign(cliAuthorizeMintSeams, seams);
    vi.unstubAllGlobals();
  });

  it("refuses a PIN without asking the passkey authenticator", async () => {
    cliAuthorizeMintSeams.duressCheck = async () => ({ kind: "normal" });
    cliAuthorizeMintSeams.unwrapPin = async () => new Uint8Array(32);
    cliAuthorizeMintSeams.pairingSecret = () => "A".repeat(43);
    const get = vi.fn();
    vi.stubGlobal("navigator", {
      credentials: { get, create: vi.fn() },
    });
    const row = ["req", "term", "read", "nonce", "daemon", "00", 0, 0] as const;
    await expect(
      // SAFETY: the unwrapPin seam above never reads the header, so an empty fixture matches everything this path uses.
      mintCliAuthorizePinProof(row, "1234", {} as never),
    ).rejects.toMatchObject({
      code: "pin_not_accepted",
      message:
        "A PIN cannot approve a CLI request. Use the passkey from pairing.",
    });
    expect(get).not.toHaveBeenCalled();
  });
});
