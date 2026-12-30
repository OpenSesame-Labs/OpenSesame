import { expect, it } from "vitest";
import profile from "../../../../../spec/conformance/retired-retention-v2.json";
import fixtures from "./fixtures/records-v2-pages-vectors.json";
import {
  encodeRetiredCredentialRecordsV2,
  parseRetiredCredentialRecordsV2,
} from "./records-v2.js";
import {
  DEFAULT_RETIRED_RETENTION_MS,
  MAX_RETIRED_RETENTION_MS,
  assertRetiredTrapRetention,
  isRetiredTrapLive,
  retiredTrapExpiresAt,
} from "./retention-v2.js";

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Missing genuine fixture value.");
  return value;
}

const { createdAt, expiresAt } = required(profile.valid[0]);
const { recordJson, expectedContextWire: context } = required(
  fixtures.vectors[0],
);
const parse = (raw: string) => parseRetiredCredentialRecordsV2(raw, context);
const invalidTimes = [Number.NaN, Number.POSITIVE_INFINITY, 0.5];

it.each(profile.valid)("shared $name retention boundary", (v) => {
  expect(() =>
    assertRetiredTrapRetention(v.createdAt, v.expiresAt),
  ).not.toThrow();
  expect(isRetiredTrapLive(v.createdAt, v.expiresAt, v.nowMs)).toBe(v.live);
});
it.each(profile.invalid)(
  "shared malformed retention refuses $createdAt $expiresAt",
  (v) => {
    expect(() =>
      assertRetiredTrapRetention(v.createdAt, v.expiresAt),
    ).toThrow();
  },
);
it("uses the shared default/max and accepts deliberate shorter retention", () => {
  expect(DEFAULT_RETIRED_RETENTION_MS).toBe(profile.defaultLifetimeMs);
  expect(MAX_RETIRED_RETENTION_MS).toBe(profile.maxLifetimeMs);
  expect(retiredTrapExpiresAt(createdAt)).toBe(expiresAt);
  expect(retiredTrapExpiresAt(createdAt, 1)).toBe(
    required(profile.valid[2]).expiresAt,
  );
  for (const bad of [0, -1, ...invalidTimes, MAX_RETIRED_RETENTION_MS + 1])
    expect(() => retiredTrapExpiresAt(createdAt, bad)).toThrow();
});

it("refuses invalid local clock and expiry overflowing canonical four-digit years", () => {
  for (const bad of [...invalidTimes, Number.MAX_SAFE_INTEGER])
    expect(() => isRetiredTrapLive(createdAt, expiresAt, bad)).toThrow();
  expect(() => retiredTrapExpiresAt("9999-12-31T23:59:59.999Z", 1)).toThrow();
});

it("requires explicit expiry, keeps expired records and preserves observations", () => {
  const original = parse(recordJson);
  const before = JSON.stringify(original);
  const parsed = parse(before);
  expect(required(parsed.traps[0]).expiresAt).toBe("2027-01-06T00:00:00.000Z");
  expect(parsed.events).toEqual(original.events);
  expect(JSON.parse(encodeRetiredCredentialRecordsV2(before, context))).toEqual(
    original,
  );
  const withoutExpiry = {
    ...original,
    traps: original.traps.map((trap) => ({ ...trap, expiresAt: undefined })),
  };
  expect(() => parse(JSON.stringify(withoutExpiry))).toThrow();
  expect(before).toBe(recordJson);
});

it.each(profile.invalid)(
  "rejects shared invalid interval $createdAt $expiresAt without repairing",
  (entry) => {
    const record = parse(recordJson);
    Object.assign(required(record.traps[0]), entry);
    const raw = JSON.stringify(record);
    expect(() => parse(raw)).toThrow();
    expect(JSON.stringify(record)).toBe(raw);
  },
);

it("expiry decoded aliases remain ambiguous and V1 cannot receive an implicit expiry", () => {
  const raw = recordJson.replace(
    '"expiresAt":',
    '"expiresAt":"2027-01-06T00:00:00.000Z","expires\\u0041t":',
  );
  expect(() => parse(raw)).toThrow();
  expect(() =>
    parse('{"v":1,"tomb":"personal","traps":[],"events":[]}'),
  ).toThrow();
});
