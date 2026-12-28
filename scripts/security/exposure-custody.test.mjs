import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  LOCAL_VAULT_CONTRACT,
  LOCAL_VAULT_CONTROLS,
} from "../lib/exposure-local-vault.mjs";
import {
  NATIVE_PROVIDER_CONTRACT,
  NATIVE_PROVIDER_CONTROLS,
} from "../lib/exposure-native-provider.mjs";
import {
  exposureViolations,
  parsePolicy,
  validatePolicy,
} from "../lib/exposure-policy.mjs";
import { POLICY } from "./exposure-gate-fixture.mjs";

const baseline = parsePolicy(
  readFileSync(new URL(`../../${POLICY}`, import.meta.url)),
);
const matrix = () => structuredClone(baseline);
const rules = (value) =>
  exposureViolations(validatePolicy(value)).map((issue) => issue.rule);

const local = "local-vault-activation";
const native = "native-provider-custody";
const imported = "bitwarden-import";
const contracts = [
  {
    id: local,
    contract: LOCAL_VAULT_CONTRACT,
    controls: LOCAL_VAULT_CONTROLS,
    rule: "EM-LOCAL-VAULT-CUSTODY",
    otherRule: "EM-IMPORT-CUSTODY",
    other: imported,
  },
  {
    id: native,
    contract: NATIVE_PROVIDER_CONTRACT,
    controls: NATIVE_PROVIDER_CONTROLS,
    rule: "EM-NATIVE-PROVIDER-CUSTODY",
    otherRule: "EM-LOCAL-VAULT-CUSTODY",
    other: local,
  },
];
const invalidFields = {
  kind: ["artifact", "policy", "online"],
  observer: ["public", "authenticated", "authorized-recipient", "link-holder"],
  verification: ["none", "server", "signature", "code-aead"],
  enforcement: ["none", "authoritative"],
};
const surface = (value, id) => value.surfaces.find((item) => item.id === id);
for (const { id, contract, controls, rule, otherRule } of contracts) {
  function fixture() {
    const value = matrix();
    return { value, row: surface(value, id) };
  }
  test(`${id} has the reviewed device-owner custody limits`, () => {
    const { value, row } = fixture();
    for (const field of [...Object.keys(invalidFields), "area", "flow"])
      assert.equal(row[field], contract[field], field);
    assert.deepEqual(row.guarantees, []);
    assert.deepEqual(row.controls, controls);
    if (id === native)
      assert.deepEqual(row.artifacts, [
        "ciphertext",
        "payload-key",
        "raw-secret",
      ]);
    assert.deepEqual(rules(value), []);
  });
  for (const control of controls) {
    test(`${id} cannot omit ${control}`, () => {
      const { value, row } = fixture();
      row.controls = row.controls.filter((item) => item !== control);
      const violations = rules(value);
      assert.ok(violations.includes(rule));
      assert.ok(!violations.includes(otherRule));
    });
  }
  const invalid = {
    ...invalidFields,
    area: ["bitwarden", "portable-drop", id === native ? local : native],
    flow: [imported, id === native ? local : "portable-secret-drop"],
  };
  for (const [field, values] of Object.entries(invalid)) {
    for (const next of values) {
      test(`${id} cannot relabel ${field} as ${next}`, () => {
        const { value, row } = fixture();
        row[field] = next;
        assert.throws(() => validatePolicy(value), /EM-SCHEMA: required/u);
      });
    }
  }
  for (const guarantee of ["single-use", "expiry", "revocation"]) {
    test(`${id} cannot claim global ${guarantee}`, () => {
      const { value, row } = fixture();
      row.guarantees = [guarantee];
      assert.throws(() => validatePolicy(value), /guarantee limits/u);
      row.enforcement = "authoritative";
      assert.throws(() => validatePolicy(value), /EM-SCHEMA: required/u);
    });
  }
  for (const artifact of contract.artifacts) {
    test(`${id} cannot hide ${artifact}`, () => {
      const { value, row } = fixture();
      row.artifacts = row.artifacts.filter((item) => item !== artifact);
      assert.throws(() => validatePolicy(value), /required artifact/u);
    });
  }
  test(`${id} cannot be removed or renamed`, () => {
    for (const rename of [false, true]) {
      const { value, row } = fixture();
      if (rename)
        row.id =
          id === native ? "renamed-provider-boundary" : "renamed-local-unlock";
      else value.surfaces = value.surfaces.filter((item) => item.id !== id);
      assert.throws(
        () => validatePolicy(value),
        new RegExp(`required boundary ${id}`, "u"),
      );
    }
  });
}
