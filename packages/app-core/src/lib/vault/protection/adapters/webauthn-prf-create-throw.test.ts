import { afterEach, describe, expect, it, vi } from "vitest";
import { startPasskeyCreateHandshake } from "../../unlock-methods.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("synchronous passkey create", () => {
  it("maps a credentials.create throw before the handshake returns", () => {
    vi.stubGlobal("PublicKeyCredential", class {});
    vi.stubGlobal("navigator", {
      credentials: {
        create: () => {
          throw new DOMException("cancelled", "NotAllowedError");
        },
      },
    });
    expect(() => startPasskeyCreateHandshake()).toThrow(
      expect.objectContaining({ code: "canceled" }),
    );
  });
});
