import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  encodeSourceDigest,
  exposureViolations,
  parsePolicy,
  validatePolicy,
} from "../lib/exposure-policy.mjs";

const baseline = parsePolicy(
  readFileSync(
    new URL("../../tools/security/exposure-matrix.json", import.meta.url),
  ),
);
const matrix = () => structuredClone(baseline);
const row = (value, id) => value.surfaces.find((surface) => surface.id === id);
const rules = (value) =>
  exposureViolations(validatePolicy(value)).map((violation) => violation.rule);

test("reviewed matrix permits public RSA keys and explicit portable-copy limits", () => {
  assert.deepEqual(rules(matrix()), []);
  const keys = row(baseline, "public-signing-keys");
  assert.deepEqual(keys.artifacts, ["public-key"]);
  assert.equal(row(baseline, "portable-secret-drop").entropyBits, 80);
  assert.deepEqual(row(baseline, "share-lifecycle").guarantees, []);
});

const portable = "portable-secret-drop";
const change = (fields) => (target) =>
  Object.assign(target, structuredClone(fields));
const controls = (...names) => change({ controls: names });
const lifecycle = (claim) =>
  change({ guarantees: [claim], enforcement: "authoritative" });
const clientOnly = change({ verification: "client-only" });

// Bind each case to its own matrix so table rows never share mutated fields.
function expectRule(id, edit, expected) {
  return () => {
    const value = matrix();
    edit(row(value, id));
    const actual = rules(value);
    assert.ok(actual.includes(expected), expected);
  };
}

const hosted = (edit, rule) => expectRule("hosted-secret-drop", edit, rule);
const offline = (edit) => expectRule(portable, edit, "EM-OFFLINE-CODE");
const listener = (...names) =>
  expectRule("host-listeners", controls(...names), "EM-LISTENERS");
const published = (artifact) =>
  expectRule(
    "public-signing-keys",
    (surface) => surface.artifacts.push(artifact),
    "EM-SECRET-PROJECTION",
  );
const forbidden = {
  "optional server code": hosted(controls(), "EM-ONLINE-PROOF"),
  "client-only code gate": hosted(clientOnly, "EM-KEY-CIPHERTEXT"),
  "no bearer admission": hosted(controls("mandatory-proof"), "EM-BEARER-FIRST"),
  "public signing secret": published("private-key"),
  "public OTP seed": published("otp-seed"),
  "exposed offline code verifier": published("code-verifier"),
  "private-field deletion projection": expectRule(
    "public-signing-keys",
    controls(),
    "EM-PUBLIC-KEYS",
  ),
  "portable code with only forty bits": offline(change({ entropyBits: 40 })),
  "unbounded portable KDF": offline(
    controls("code-derived-aead", "cryptographic-random"),
  ),
  "portable ciphertext beside its key": expectRule(
    portable,
    clientOnly,
    "EM-KEY-CIPHERTEXT",
  ),
  "offline one-use claim": expectRule(
    portable,
    lifecycle("single-use"),
    "EM-LIFECYCLE",
  ),
  "revocation borrowed from another endpoint": expectRule(
    "share-lifecycle",
    lifecycle("revocation"),
    "EM-LIFECYCLE",
  ),
  "secondary listener omitted": listener(
    "explicit-network-bind",
    "joined-listener-lifetime",
  ),
  "detached listener": listener(
    "all-listeners-classified",
    "explicit-network-bind",
  ),
  "implicit proof-policy weakening": expectRule(
    "est-policy",
    controls(),
    "EM-POLICY-OMISSION",
  ),
  "four-byte stored enrollment credential": expectRule(
    "est-password",
    change({ minSecretBytes: 4 }),
    "EM-WEAK-ENROLLMENT",
  ),
  "ingress leaf substituted for client": expectRule(
    "certificate-binding",
    controls(),
    "EM-ORIGINATING-CLIENT",
  ),
};
for (const [name, check] of Object.entries(forbidden))
  test(`forbids ${name}`, check);

const budget = (field, value) => (surface) => {
  surface.budget[field] = value;
};
const omitControl = (name) => (surface) => {
  surface.controls = surface.controls.filter((control) => control !== name);
};
for (const [field, value] of [
  ["storage", "process-local"],
  ["admission", "after-verification"],
  ["atomicity", "read-then-write"],
  ["eviction", "live-eviction"],
  ["sharing", "per-route"],
  ["scope", "activation"],
  ["scope", "ip"],
  ["scope", "global"],
]) {
  test(
    `oracle budget rejects ${field}=${value}`,
    expectRule("account-totp", budget(field, value), "EM-GUESS-BUDGET"),
  );
}

test(
  "changing the owner to an unrelated durable bucket does not count as protection",
  expectRule("account-totp", budget("scope", "send"), "EM-BUDGET-SCOPE"),
);

test("EST source isolation is an explicit long-credential contract", () => {
  assert.deepEqual(rules(baseline), []);
  assert.equal(row(baseline, "est-password").budget.scope, "profile-source");
});

for (const scope of ["profile", "ip", "account", "global"]) {
  test(
    `EST cannot substitute the ${scope} scope for its reviewed partition`,
    expectRule("est-password", budget("scope", scope), "EM-BUDGET-SCOPE"),
  );
}

test(
  "caller-selected or unbound EST source labels are not sufficient",
  expectRule(
    "est-password",
    omitControl("trusted-budget-source"),
    "EM-BUDGET-SOURCE",
  ),
);

test(
  "a source partition cannot justify a short EST secret",
  expectRule("est-password", change({ minSecretBytes: 6 }), "EM-BUDGET-SOURCE"),
);

test("a short account code cannot borrow EST's source partition", () => {
  const value = matrix();
  const account = row(value, "account-totp");
  account.budget.scope = "profile-source";
  account.controls.push("trusted-budget-source");
  assert.ok(rules(value).includes("EM-BUDGET-SOURCE"));
  assert.ok(rules(value).includes("EM-BUDGET-SCOPE"));
});

for (const id of [
  "bitwarden-account",
  "bitwarden-send",
  "bitwarden-api-key",
  "bitwarden-device-code",
]) {
  const without = (name) =>
    expectRule(id, omitControl(name), "EM-BUDGET-OWNER");
  test(
    `${id} requires validated owners before budget allocation`,
    without("validated-budget-owner"),
  );
  test(
    `${id} cannot exhaust unrelated owners through shared capacity`,
    without("owner-isolated-capacity"),
  );
}

const exportControls = () => [
  "explicit-export-grant",
  "recipient-bound",
  "step-up",
];
function addShare(value, id, artifact, fields) {
  const template = row(value, "share-lifecycle");
  const surface = {
    ...structuredClone(template),
    id,
    artifacts: [artifact],
    ...fields,
  };
  value.surfaces.push(surface);
  return surface;
}

test("splitting ciphertext and payload key into separate endpoints does not hide co-exposure", () => {
  const value = matrix();
  addShare(value, "ciphertext-endpoint", "ciphertext", {
    flow: "split-flow",
    verification: "client-only",
  });
  addShare(value, "key-endpoint", "payload-key", {
    flow: "split-flow",
    verification: "none",
    controls: [],
    enforcement: "none",
  });
  const violations = exposureViolations(validatePolicy(value));
  assert.ok(
    violations.some(
      (item) =>
        item.surface === "ciphertext-endpoint" &&
        item.rule === "EM-KEY-CIPHERTEXT",
    ),
  );
});

test("key custody by a different authorized observer does not falsely imply public disclosure", () => {
  const value = matrix();
  addShare(value, "public-ciphertext", "ciphertext", {
    flow: "separate-custody",
    observer: "public",
  });
  addShare(value, "recipient-key", "payload-key", {
    flow: "separate-custody",
    observer: "authorized-recipient",
    controls: exportControls(),
  });
  assert.deepEqual(rules(value), []);
});

test("an authorized export still requires grant, recipient binding and step-up", () => {
  const value = matrix();
  const exported = addShare(value, "credential-export", "private-key", {
    observer: "authorized-recipient",
  });
  assert.ok(rules(value).includes("EM-EXPORT"));
  exported.controls = exportControls();
  assert.deepEqual(rules(value), []);
});

// Every edit gets a fresh policy, including its nested surface and source rows.
const changeFirst = (fields) => (policy) =>
  Object.assign(policy.surfaces[0], fields);
const fingerprint = (digest) => (policy) => {
  const { sources } = policy;
  sources[Object.keys(sources)[0]] = digest;
};

const invalid = {
  "unknown version": change({ version: 2 }),
  "unknown policy field": change({ ignore: true }),
  "empty surfaces": change({ surfaces: [] }),
  "duplicate surface": ({ surfaces }) => surfaces.push(surfaces[0]),
  "deleted required surface": ({ surfaces }) => surfaces.shift(),
  "weakened required observer": (policy) => {
    row(policy, "public-signing-keys").observer = "device-owner";
  },
  "reclassified required boundary": (policy) => {
    row(policy, portable).kind = "projection";
  },
  "empty implementation": changeFirst({ implementation: [] }),
  "empty regressions": changeFirst({ regressions: [] }),
  "unknown control": ({ surfaces }) =>
    surfaces[0].controls.push("captcha-is-enough"),
  "unknown artifact": ({ surfaces }) => surfaces[0].artifacts.push("trust-me"),
  "duplicate control": ({ surfaces }) =>
    surfaces[0].controls.push(surfaces[0].controls[0]),
  "empty fingerprint inventory": change({ sources: {} }),
  "invalid fingerprint": fingerprint("1234"),
  "contiguous fingerprint": fingerprint("a".repeat(64)),
  "unbound fingerprint": ({ sources }) => {
    sources["unused.ts"] = encodeSourceDigest("a".repeat(64));
  },
  "no review reason": changeFirst({ review: "" }),
};
for (const [name, mutate] of Object.entries(invalid)) {
  test(`schema refuses ${name}`, () => {
    const value = matrix();
    mutate(value);
    assert.throws(() => validatePolicy(value), /EM-SCHEMA/u);
  });
}

test("duplicate JSON fields, including escaped names, cannot override unsafe declarations", () => {
  for (const key of ['"version"', '"ver\\u0073ion"']) {
    const raw = JSON.stringify(baseline).replace(
      '"version":1',
      `"version":1,${key}:1`,
    );
    assert.throws(
      () => parsePolicy(Buffer.from(raw)),
      /duplicate JSON property/u,
    );
  }
  assert.throws(() => parsePolicy(Buffer.from('{"version":')), SyntaxError);
  assert.throws(() => parsePolicy(Buffer.from([0xff])), /encoded data/u);
});
