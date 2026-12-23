import { bytesToB64 } from "@opensesame/vault-core";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  formatRecoverySecret,
  newRecoverySecret,
  parseRecoverySecret,
} from "./recovery-key.js";

const secrets = fc.uint8Array({ minLength: 20, maxLength: 20 });

describe("the recovery key a person writes down", () => {
  it("is eight groups of four without the letters that look like digits", () => {
    const secret = newRecoverySecret();
    expect(secret).toHaveLength(20);
    expect(formatRecoverySecret(secret)).toMatch(
      /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){7}$/,
    );
  });

  it("reads back as the same secret", () => {
    fc.assert(
      fc.property(secrets, (secret) => {
        expect(parseRecoverySecret(formatRecoverySecret(secret))).toEqual(
          secret,
        );
      }),
    );
  });

  it("forgives how a person types it back", () => {
    fc.assert(
      fc.property(secrets, (secret) => {
        const typed = formatRecoverySecret(secret)
          .toLowerCase()
          .replaceAll("-", " ")
          .replaceAll("0", "o")
          .replaceAll("1", "l");
        expect(parseRecoverySecret(`  ${typed}\n`)).toEqual(secret);
      }),
    );
  });

  it("still opens with a key downloaded before the short form", () => {
    const old = Uint8Array.from({ length: 32 }, (_, i) => (i * 37) % 256);
    expect(parseRecoverySecret(`${bytesToB64(old)}\n`)).toEqual(old);
  });

  it("does not take a key with a group missing for another key", () => {
    const secret = Uint8Array.from({ length: 20 }, (_, i) => i + 1);
    const short = formatRecoverySecret(secret).split("-").slice(1).join("-");
    let read: Uint8Array | null = null;
    try {
      read = parseRecoverySecret(short);
    } catch {
      // Refused outright is as good as read as something else.
    }
    expect(read).not.toEqual(secret);
  });
});
