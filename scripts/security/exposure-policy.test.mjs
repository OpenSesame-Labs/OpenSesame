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

for (const [name, artifact] of [
  ["public signing secret", "private-key"],
  ["public OTP seed", "otp-seed"],
  ["exposed offline code verifier", "code-verifier"],
]) {
  test(`forbids ${name}`, () => {
    const value = matrix();
    row(value, "public-signing-keys").artifacts.push(artifact);
    assert.ok(rules(value).includes("EM-SECRET-PROJECTION"));
  });
}
const forbidden = [
  [
    "optional server code",
    "hosted-secret-drop",
    { controls: [] },
    "EM-ONLINE-PROOF",
  ],
  [
    "client-only code gate",
    "hosted-secret-drop",
    { verification: "client-only" },
    "EM-KEY-CIPHERTEXT",
  ],
  [
    "no bearer admission",
    "hosted-secret-drop",
    { controls: ["mandatory-proof"] },
    "EM-BEARER-FIRST",
  ],
  [
    "private-field deletion projection",
    "public-signing-keys",
    { controls: [] },
    "EM-PUBLIC-KEYS",
  ],
  [
    "portable code with only forty bits",
    "portable-secret-drop",
    { entropyBits: 40 },
    "EM-OFFLINE-CODE",
  ],
  [
    "unbounded portable KDF",
    "portable-secret-drop",
    { controls: ["code-derived-aead", "cryptographic-random"] },
    "EM-OFFLINE-CODE",
  ],
  [
    "portable ciphertext beside its key",
    "portable-secret-drop",
    { verification: "client-only" },
    "EM-KEY-CIPHERTEXT",
  ],
  [
    "offline one-use claim",
    "portable-secret-drop",
    { guarantees: ["single-use"], enforcement: "authoritative" },
    "EM-LIFECYCLE",
  ],
  [
    "revocation borrowed from another endpoint",
    "share-lifecycle",
    { guarantees: ["revocation"], enforcement: "authoritative" },
    "EM-LIFECYCLE",
  ],
  [
    "secondary listener omitted",
    "host-listeners",
    { controls: ["explicit-network-bind", "joined-listener-lifetime"] },
    "EM-LISTENERS",
  ],
  [
    "detached listener",
    "host-listeners",
    { controls: ["all-listeners-classified", "explicit-network-bind"] },
    "EM-LISTENERS",
  ],
  [
    "implicit proof-policy weakening",
    "est-policy",
    { controls: [] },
    "EM-POLICY-OMISSION",
  ],
  [
    "four-byte stored enrollment credential",
    "est-password",
    { minSecretBytes: 4 },
    "EM-WEAK-ENROLLMENT",
  ],
  [
    "ingress leaf substituted for client",
    "certificate-binding",
    { controls: [] },
    "EM-ORIGINATING-CLIENT",
  ],
];
for (const [name, id, fields, expected] of forbidden) {
  test(`forbids ${name}`, () => {
    const value = matrix();
    Object.assign(row(value, id), fields);
    assert.ok(rules(value).includes(expected));
  });
}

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
  test(`oracle budget rejects ${field}=${value}`, () => {
    const policy = matrix();
    row(policy, "account-totp").budget[field] = value;
    assert.ok(rules(policy).includes("EM-GUESS-BUDGET"));
  });
}

test("changing the owner to an unrelated durable bucket does not count as protection", () => {
  const value = matrix();
  row(value, "account-totp").budget.scope = "send";
  assert.ok(rules(value).includes("EM-BUDGET-SCOPE"));
});

test("EST source isolation is an explicit long-credential contract", () => {
  assert.deepEqual(rules(baseline), []);
  assert.equal(row(baseline, "est-password").budget.scope, "profile-source");
});

for (const scope of ["profile", "ip", "account", "global"]) {
  test(`EST cannot substitute the ${scope} scope for its reviewed partition`, () => {
    const value = matrix();
    row(value, "est-password").budget.scope = scope;
    assert.ok(rules(value).includes("EM-BUDGET-SCOPE"));
  });
}

test("caller-selected or unbound EST source labels are not sufficient", () => {
  const value = matrix();
  const est = row(value, "est-password");
  est.controls = est.controls.filter(
    (control) => control !== "trusted-budget-source",
  );
  assert.ok(rules(value).includes("EM-BUDGET-SOURCE"));
});

test("a source partition cannot justify a short EST secret", () => {
  const value = matrix();
  row(value, "est-password").minSecretBytes = 6;
  assert.ok(rules(value).includes("EM-BUDGET-SOURCE"));
});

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
  for (const [title, control] of [
    [
      "requires validated owners before budget allocation",
      "validated-budget-owner",
    ],
    [
      "cannot exhaust unrelated owners through shared capacity",
      "owner-isolated-capacity",
    ],
  ]) {
    test(`${id} ${title}`, () => {
      const value = matrix();
      const surface = row(value, id);
      surface.controls = surface.controls.filter((item) => item !== control);
      assert.ok(rules(value).includes("EM-BUDGET-OWNER"));
    });
  }
}

test("splitting ciphertext and payload key into separate endpoints does not hide co-exposure", () => {
  const value = matrix();
  const common = row(value, "share-lifecycle");
  value.surfaces.push({
    ...structuredClone(common),
    id: "ciphertext-endpoint",
    flow: "split-flow",
    artifacts: ["ciphertext"],
    verification: "client-only",
  });
  value.surfaces.push({
    ...structuredClone(common),
    id: "key-endpoint",
    flow: "split-flow",
    artifacts: ["payload-key"],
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
  const common = row(value, "share-lifecycle");
  value.surfaces.push({
    ...structuredClone(common),
    id: "public-ciphertext",
    flow: "separate-custody",
    observer: "public",
    artifacts: ["ciphertext"],
  });
  value.surfaces.push({
    ...structuredClone(common),
    id: "recipient-key",
    flow: "separate-custody",
    observer: "authorized-recipient",
    artifacts: ["payload-key"],
    controls: ["explicit-export-grant", "recipient-bound", "step-up"],
  });
  assert.deepEqual(rules(value), []);
});

test("an authorized export still requires grant, recipient binding and step-up", () => {
  const value = matrix();
  const common = row(value, "share-lifecycle");
  value.surfaces.push({
    ...structuredClone(common),
    id: "credential-export",
    observer: "authorized-recipient",
    artifacts: ["private-key"],
  });
  assert.ok(rules(value).includes("EM-EXPORT"));
  value.surfaces.at(-1).controls = [
    "explicit-export-grant",
    "recipient-bound",
    "step-up",
  ];
  assert.deepEqual(rules(value), []);
});

// Every edit gets a fresh policy, including its nested surface and source rows.

const change = (fields) => (target) => Object.assign(target, fields);
const changeFirst = (fields) => (policy) =>
  Object.assign(policy.surfaces[0], fields);
const fingerprint = (digest) => (policy) => {
  const { sources } = policy;
  sources[Object.keys(sources)[0]] = digest;
};

const invalid = [
  ["unknown version", change({ version: 2 })],
  ["unknown policy field", change({ ignore: true })],
  ["empty surfaces", change({ surfaces: [] })],
  ["duplicate surface", ({ surfaces }) => surfaces.push(surfaces[0])],
  ["deleted required surface", ({ surfaces }) => surfaces.shift()],
  [
    "weakened required observer",
    (policy) => {
      row(policy, "public-signing-keys").observer = "device-owner";
    },
  ],
  [
    "reclassified required boundary",
    (policy) => {
      row(policy, "portable-secret-drop").kind = "projection";
    },
  ],
  ["empty implementation", changeFirst({ implementation: [] })],
  ["empty regressions", changeFirst({ regressions: [] })],
  [
    "unknown control",
    ({ surfaces }) => surfaces[0].controls.push("captcha-is-enough"),
  ],
  [
    "unknown artifact",
    ({ surfaces }) => surfaces[0].artifacts.push("trust-me"),
  ],
  [
    "duplicate control",
    ({ surfaces }) => surfaces[0].controls.push(surfaces[0].controls[0]),
  ],
  ["empty fingerprint inventory", change({ sources: {} })],
  ["invalid fingerprint", fingerprint("1234")],
  ["contiguous fingerprint", fingerprint("a".repeat(64))],
  [
    "unbound fingerprint",
    ({ sources }) => {
      sources["unused.ts"] = encodeSourceDigest("a".repeat(64));
    },
  ],
  ["no review reason", changeFirst({ review: "" })],
];
for (const [name, mutate] of invalid) {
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
