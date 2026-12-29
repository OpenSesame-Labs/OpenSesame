import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderModule as quorum } from "../../scripts/emit-quorum-types.mjs";
import { renderModule as mail } from "../../scripts/emit-reset-mail-types.mjs";
import { RESET_MAIL_TYPES } from "./password-reset/mail-type.generated.js";
import { QUORUM_TYPES } from "./quorum/item-types.generated.js";
import { GUARDIAN_SHARE_TYPE, TRUSTED_CIRCLE_TYPE } from "./quorum/records.js";

const marketplace = new URL(
  "../../../../marketplace/item-types/optional/",
  import.meta.url,
);

function checkEmbedded(
  types: readonly { id: string; version: string; text: string }[],
  render: () => string,
) {
  for (const { id, text, version } of types) {
    const source = readFileSync(new URL(`${id}.json`, marketplace), "utf8");
    it(`${id}: the text equals the marketplace file byte for byte`, () => {
      expect(text).toBe(source);
    });
    it(`${id}: the version equals the one the file declares`, () => {
      expect(version).toBe(JSON.parse(source).metadata.version);
    });
  }

  it("is what the generator writes (before formatting)", () => {
    const output = render();
    for (const { text, version } of types) {
      expect(output).toContain(JSON.stringify(text));
      expect(output).toContain(JSON.stringify(version));
    }
  });
}

describe("the embedded reset mailbox type", () => {
  it("is the one type the mailboxes are kept in", () => {
    expect(RESET_MAIL_TYPES.map((type) => type.id)).toEqual(["email-account"]);
  });
  checkEmbedded(RESET_MAIL_TYPES, mail);
});

describe("the embedded quorum item types", () => {
  it("are the two types the records are kept in", () => {
    expect(QUORUM_TYPES.map((type) => type.id)).toEqual([
      TRUSTED_CIRCLE_TYPE,
      GUARDIAN_SHARE_TYPE,
    ]);
  });
  checkEmbedded(QUORUM_TYPES, quorum);
});
