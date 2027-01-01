import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { CAPABILITY_CATALOG } from "@opensesame/app-core/lib/capabilities/catalog.js";
import { describe, test } from "vitest";
import {
  CATALOG,
  descriptor,
  policy,
  selection,
} from "./capability-fixtures.mjs";
import { distributedCapabilities } from "./capability-profile.mjs";

const household = () =>
  selection([], ["sharing.household"], { transport: "sharing.drops" });
function distribute(
  mode,
  installationSelection,
  instancePolicy = null,
  catalog = CATALOG,
) {
  return distributedCapabilities(
    catalog,
    { name: "p", instancePolicy, installationSelection },
    mode,
  );
}

describe("distributedCapabilities", () => {
  test("personal-local (null policy) permits every optional root; hardened keeps core + closure", () => {
    const sets = distribute("hardened", selection([], ["connectors.external"]));
    assert.deepEqual([...sets.distributed].sort(), [
      "connectors.external",
      "vault.passwords",
    ]);
    assert.deepEqual([...sets.core], ["vault.passwords"]);
  });
  test("selective always distributes the whole catalog but still validates", () => {
    assert.equal(
      distribute("selective", null).distributed.size,
      CATALOG.capabilities.length,
    );
    assert.throws(
      () => distribute("selective", null, policy(["nope"], [])),
      /unknown capability "nope"/,
    );
  });
  test("an alternative that is always-on is carried by every build, not refused as not permitted", () => {
    const sets = distribute("hardened", household(), null, {
      ...CATALOG,
      capabilities: CATALOG.capabilities.map((entry) =>
        entry.id === "sharing.drops" ? descriptor(entry.id, "core") : entry,
      ),
    });
    assert.ok(sets.closure.has("sharing.household"));
    assert.ok(!sets.closure.has("sharing.drops"));
    assert.ok(sets.distributed.has("sharing.drops"));
  });
  test("an optional alternative outside the policy is still refused", () => {
    assert.throws(
      () =>
        distribute("hardened", household(), policy([], ["sharing.household"])),
      /alternative "sharing.drops" for slot "transport" is not permitted/,
    );
  });
});

// The real catalog can change independently of the fixture, as sharing.drops did.
describe("checked-in capability profiles", () => {
  const dir = new URL("../../capability-profiles/", import.meta.url);
  const profiles = readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => JSON.parse(readFileSync(new URL(name, dir), "utf8")))
    .filter((profile) => profile.expectInvalid !== true);
  test("there are profiles to check", () => {
    assert.ok(profiles.length >= 5);
  });
  for (const profile of profiles) {
    test.each(["selective", "hardened"])(
      `${profile.name} validates against the catalog (%s)`,
      (mode) => {
        const sets = distributedCapabilities(CAPABILITY_CATALOG, profile, mode);
        assert.ok(sets.distributed.size > 0);
      },
    );
  }
});
