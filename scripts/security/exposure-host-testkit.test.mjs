import assert from "node:assert/strict";
import { test } from "node:test";
import {
  coverageViolations,
  sha256,
  sourceArea,
} from "../lib/exposure-coverage.mjs";
import {
  HOST_TESTKIT_CONTRACT,
  HOST_TESTKIT_CONTROLS,
} from "../lib/exposure-host-testkit.mjs";
import { encodeSourceDigest, validatePolicy } from "../lib/exposure-policy.mjs";
import {
  assertBindings,
  assertCheckerDrift,
  assertRefChecks,
  assertSourceDrift,
  assertUnclassifiedHelper,
  matrix,
  rules,
  snapshot,
  surface,
} from "./exposure-gate-fixture.mjs";

const ID = "host-testkit-listener";
const row = (value, id = ID) => surface(value, id);

test("the synthetic listener has its own mandatory, limited classification", () => {
  const value = matrix();
  for (const field of [
    "kind",
    "area",
    "flow",
    "observer",
    "verification",
    "enforcement",
  ])
    assert.equal(row(value)[field], HOST_TESTKIT_CONTRACT[field], field);
  assert.deepEqual(row(value).artifacts, ["authority-api"]);
  assert.deepEqual(row(value).guarantees, []);
  assert.deepEqual(rules(value), []);
  assert.ok(!row(value).controls.includes("joined-listener-lifetime"));
  assert.ok(
    row(value, "host-listeners").controls.includes("joined-listener-lifetime"),
  );
});

for (const control of [
  "all-listeners-classified",
  "explicit-network-bind",
  ...HOST_TESTKIT_CONTROLS,
]) {
  test(`the synthetic listener cannot omit ${control}`, () => {
    const value = matrix();
    row(value).controls = row(value).controls.filter(
      (item) => item !== control,
    );
    assert.ok(rules(value).includes("EM-HOST-TESTKIT-LISTENER"));
  });
}

test("the synthetic listener cannot claim the production joined lifetime or extra controls", () => {
  for (const control of ["joined-listener-lifetime", "step-up"]) {
    const value = matrix();
    row(value).controls.push(control);
    assert.ok(rules(value).includes("EM-HOST-TESTKIT-LISTENER"), control);
  }
});

test("the mandatory synthetic listener cannot be removed, renamed or relabeled", () => {
  for (const field of [
    "remove",
    "id",
    "kind",
    "area",
    "flow",
    "observer",
    "verification",
    "enforcement",
    "artifacts",
    "guarantees",
  ]) {
    const value = matrix();
    if (field === "remove")
      value.surfaces = value.surfaces.filter((item) => item.id !== ID);
    else if (field === "artifacts" || field === "guarantees")
      row(value)[field] = field === "artifacts" ? [] : ["expiry"];
    else
      row(value)[field] = {
        id: "renamed-testkit-listener",
        kind: "listener",
        area: "bitwarden",
        flow: "host-listeners",
        observer: "authenticated",
        verification: "server",
        enforcement: "authoritative",
      }[field];
    assert.throws(() => validatePolicy(value), /EM-SCHEMA: required/u, field);
  }
});

test("another listener cannot borrow the synthetic exception", () => {
  const value = matrix();
  value.surfaces.push({
    ...structuredClone(row(value)),
    id: "impostor-testkit-listener",
    flow: "impostor-testkit-listener",
  });
  assert.ok(rules(value).includes("EM-HOST-TESTKIT-LISTENER"));
  const production = matrix();
  row(production, "host-listeners").kind = "testkit-listener";
  assert.throws(
    () => validatePolicy(production),
    /required kind for host-listeners/u,
  );
  const missingJoin = matrix();
  row(missingJoin, "host-listeners").controls = row(
    missingJoin,
    "host-listeners",
  ).controls.filter((item) => item !== "joined-listener-lifetime");
  assert.ok(rules(missingJoin).includes("EM-LISTENERS"));
});

test("every fixed implementation and regression must remain bound to the synthetic row", () => {
  assertBindings(ID, HOST_TESTKIT_CONTRACT, "host-listeners");
});

test("testkit discovery covers nested test and support files within its bounded lane", () => {
  for (const path of [
    "crates/gateway/src/testkit.rs",
    "crates/gateway/src/testkit/future.rs",
    "crates/gateway/src/testkit/nested/future.rs",
    "crates/gateway/src/testkit/fixtures/listener.rs",
    "crates/gateway/src/testkit/test_support/helper.rs",
    "crates/gateway/src/testkit/test-support/helper.rs",
    "crates/gateway/src/testkit/future_tests.rs",
    "crates/gateway/src/testkit/tests/future.rs",
  ])
    assert.equal(sourceArea(path), "host-admission", path);
  for (const path of [
    "crates/gateway/src/testkits/future.rs",
    "crates/gateway/src/unrelated/future.rs",
  ])
    assert.equal(sourceArea(path), undefined, path);
});

test("a new helper hash on the production listener cannot steal the testkit boundary", () => {
  const value = matrix();
  const path = "crates/gateway/src/testkit/nested/future.rs";
  row(value, "host-listeners").implementation.push(path);
  value.sources[path] = encodeSourceDigest(sha256(Buffer.alloc(0)));
  validatePolicy(value);
  assert.ok(
    coverageViolations(value, snapshot(path)).some((issue) =>
      issue.startsWith(`EM-COVERAGE: unclassified protected source ${path};`),
    ),
  );
});

test("the actual gate rejects changes to fixture, guards and regressions", (t) => {
  assertSourceDrift(
    t,
    [
      "crates/gateway/src/testkit/mod.rs",
      "crates/gateway/src/testkit/server.rs",
      "crates/gateway/src/testkit/state.rs",
      "crates/gateway/src/middleware/auth.rs",
      "crates/connection-broker/src/constructor.rs",
      "crates/gateway/tests/testkit.rs",
      "crates/gateway/tests/host-consumer.test.ts",
      "crates/connection-broker/src/constructor_tests.rs",
    ],
    /EM-DRIFT: reviewed implementation changed/u,
  );
});

for (const path of [
  "crates/gateway/src/testkit/fixtures/listener.rs",
  "crates/gateway/src/testkit/test_support/helper.rs",
  "crates/gateway/src/testkit/test-support/helper.rs",
]) {
  test(`a new helper ${path} is rejected in worktree, index and commit snapshots`, (t) => {
    const { f, rule } = assertUnclassifiedHelper(
      t,
      path,
      "pub fn future_fixture() {}\n",
    );
    assertRefChecks(f, f.commit("unclassified testkit helper"), rule);
  });
}

test("the fixture contract is an actual checker dependency", (t) => {
  assertCheckerDrift(t, "scripts/lib/exposure-host-testkit.mjs");
});
