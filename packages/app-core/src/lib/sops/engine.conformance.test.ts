/** @vitest-environment node */
/**
 * Conformance against the pinned upstream SOPS v3.13.3.
 *
 * Part A runs everywhere: every checked-in fixture the pinned binary
 * produced opens in the browser engine and matches the binary's own
 * decrypt output (SB-001, SB-002, SB-006 … SB-013, SB-036, SB-037).
 *
 * The other direction — browser → upstream, and both edit directions —
 * runs against the live pinned binary in `engine.oracle.test.ts`.
 */
import { describe, expect, it } from "vitest";
import {
  type FixtureCase,
  type Loose,
  looseDocuments,
  readExpected,
  readFixture,
  readIdentities,
  readManifest,
  requireFixture,
} from "./test/fixtures.js";
import { NEVER, TestSession } from "./test-support.js";

const manifest = readManifest();
const ids = readIdentities();
const identitiesFor = (fixture: FixtureCase) =>
  fixture.identities.map((index) => ids[index]?.identity ?? "");

describe("SB-001/002 upstream fixtures open in the browser engine", () => {
  expect(manifest.sopsVersion).toBe("3.13.3");
  expect(manifest.sourceCommit).toBe(
    "26e2f4784ca61353082c32dbd987c25eda086dc9",
  );
  for (const fixture of manifest.cases) {
    it(`opens ${fixture.name} and matches upstream's decrypt output`, async () => {
      const session = new TestSession();
      const cipher = readFixture(`${fixture.name}.enc.${fixture.format}`);
      const opened = await session.engine.open(cipher, fixture.format, {
        identities: identitiesFor(fixture),
        permit: session.permit(),
        signal: NEVER,
      });
      const expected = looseDocuments(readExpected(fixture), fixture.format);
      expect(looseDocuments(opened.plaintext, fixture.format)).toEqual(
        expected,
      );
      expect(opened.inspection.version).toBe("3.13.3");
      if (
        fixture.decryptedJsonAvailable &&
        fixture.format === "yaml" &&
        fixture.name !== "multi"
      ) {
        // The JSON rendering upstream produced from the same file: comments
        // vanish, so compare entries and values only.
        const stripComments = (value: Loose): Loose => {
          if ("map" in value)
            return {
              map: value.map
                .filter((item) => !("comment" in item))
                .map((item) =>
                  "key" in item
                    ? { key: item.key, value: stripComments(item.value) }
                    : item,
                ),
            };
          if ("seq" in value)
            return {
              seq: value.seq
                .filter((item) => !("comment" in item))
                .map(stripComments),
            };
          return value;
        };
        const asJson = looseDocuments(readExpected(fixture, "json"), "json");
        expect([
          stripComments(
            looseDocuments(opened.plaintext, "yaml")[0] ?? { null: true },
          ),
        ]).toEqual(asJson.map(stripComments));
      }
    });
  }

  it("SB-037: the 2-of-3 fixture needs two distinct groups", async () => {
    const session = new TestSession();
    const cipher = readFixture("groups-2of3.enc.yaml");
    await expect(
      session.engine.open(cipher, "yaml", {
        identities: [ids[0]?.identity ?? ""],
        permit: session.permit(),
        signal: NEVER,
      }),
    ).rejects.toMatchObject({ code: "insufficient_groups" });
    await expect(
      session.engine.open(cipher, "yaml", {
        identities: [ids[0]?.identity ?? "", ids[3]?.identity ?? ""],
        permit: session.permit(),
        signal: NEVER,
      }),
    ).rejects.toMatchObject({ code: "insufficient_groups" });
    const opened = await session.engine.open(cipher, "yaml", {
      identities: [ids[1]?.identity ?? "", ids[2]?.identity ?? ""],
      permit: session.permit(),
      signal: NEVER,
    });
    expect(opened.report.openedGroups).toBe(2);
  });

  it("SB-014/015: a legacy clear comment is kept unauthenticated; a broken encrypted comment is refused", async () => {
    const session = new TestSession();
    const cipher = readFixture("basic-yaml.enc.yaml");
    const withLegacy = cipher.replace(
      "hello:",
      "# legacy clear comment\nhello:",
    );
    const fixture = requireFixture(manifest, "basic-yaml");
    const opened = await session.engine.open(withLegacy, "yaml", {
      identities: identitiesFor(fixture),
      permit: session.permit(),
      signal: NEVER,
    });
    expect(opened.plaintext).toMatch(/# legacy clear comment/u);
    const broken = cipher.replace(
      "hello:",
      "#ENC[AES256_GCM,data:AAAA,iv:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=,tag:AAAAAAAAAAAAAAAAAAAAAA==,type:comment]\nhello:",
    );
    await expect(
      session.engine.open(broken, "yaml", {
        identities: identitiesFor(fixture),
        permit: session.permit(),
        signal: NEVER,
      }),
    ).rejects.toMatchObject({ code: "authentication_failed" });
  });
});
