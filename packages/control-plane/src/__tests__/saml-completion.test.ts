import { overlapCast } from "@opensesame/os-domain";
import { describe, expect, it } from "vitest";
import type { AppContext } from "../context.js";
import {
  issueCompletionCode,
  takeSamlCompletion,
} from "../interactions/saml-completion.js";

const NOW = 1_800_000_000_000;
const COMPLETION = {
  interactionUid: "interaction-1",
  result: {
    subject: "ada",
    nameIdFormat: "urn:oasis:names:tc:SAML:2.0:nameid-format:persistent",
    organizationId: "org-1",
  },
};

/** The two things a completion code reads: the pepper and the replay ledger. */
function context(): AppContext {
  const used = new Set<string>();
  return overlapCast({
    config: { claimPepper: "test-only-pepper" },
    stores: {
      saml: {
        replay: {
          async seen(id: string) {
            if (used.has(id)) return true;
            used.add(id);
            return false;
          },
        },
      },
    },
  });
}

function parts(code: string): [string, string, string, string] {
  const [version = "", iv = "", tag = "", sealed = ""] = code.split(".");
  return [version, iv, tag, sealed];
}

/** The same bytes in a base64url spelling the encoder never produces. */
function respelled(value: string): string {
  return `${value}=`;
}

describe("SAML completion codes", () => {
  it("opens once", async () => {
    const ctx = context();
    const code = issueCompletionCode(ctx, COMPLETION, NOW);
    expect(await takeSamlCompletion(ctx, code, NOW)).toEqual(COMPLETION);
    expect(await takeSamlCompletion(ctx, code, NOW)).toBeUndefined();
  });

  it.each([4, 8, 12, 13, 14, 15])(
    "refuses a tag cut to %i bytes",
    async (length) => {
      const ctx = context();
      const [version, iv, tag, sealed] = parts(
        issueCompletionCode(ctx, COMPLETION, NOW),
      );
      const short = Buffer.from(tag, "base64url")
        .subarray(0, length)
        .toString("base64url");
      expect(
        await takeSamlCompletion(
          ctx,
          [version, iv, short, sealed].join("."),
          NOW,
        ),
      ).toBeUndefined();
    },
  );

  it.each([
    ["nonce", 1],
    ["tag", 2],
    ["payload", 3],
  ])("does not open a used code whose %s is respelled", async (_, index) => {
    const ctx = context();
    const code = issueCompletionCode(ctx, COMPLETION, NOW);
    expect(await takeSamlCompletion(ctx, code, NOW)).toEqual(COMPLETION);
    const again = parts(code)
      .map((part, at) => (at === index ? respelled(part) : part))
      .join(".");
    expect(await takeSamlCompletion(ctx, again, NOW)).toBeUndefined();
  });

  it("does not open a used code with a part added", async () => {
    const ctx = context();
    const code = issueCompletionCode(ctx, COMPLETION, NOW);
    expect(await takeSamlCompletion(ctx, code, NOW)).toEqual(COMPLETION);
    expect(await takeSamlCompletion(ctx, `${code}.x`, NOW)).toBeUndefined();
  });

  it("refuses an expired code", async () => {
    const ctx = context();
    const code = issueCompletionCode(ctx, COMPLETION, NOW);
    expect(
      await takeSamlCompletion(ctx, code, NOW + 2 * 60 * 1000),
    ).toBeUndefined();
  });
});
