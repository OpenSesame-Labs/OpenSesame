import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  CANONICAL,
  REGISTRY,
  REQUIRED_EXCEPTIONS,
  STATUSES,
  allowlist,
  checkBill,
  checkRoot,
  isCryptoPackage,
  repoRootFromGate,
} from "./crypto-cbom-gate.mjs";

const GATE = fileURLToPath(new URL("./crypto-cbom-gate.mjs", import.meta.url));
const EMPTY_NPM = '{"packages":{"":{}}}\n';

function known(id) {
  const row = REGISTRY.find((entry) => entry.id === id);
  if (!row) throw new Error(`missing registry id ${id}`);
  return row;
}

function row(id, packages = [], callers = ["crates/audit"]) {
  const spec = known(id);
  return {
    id,
    primitive: spec.primitive,
    status: spec.status,
    callers,
    packages,
  };
}

function exceptions(extra = []) {
  return [
    {
      id: "bitwarden-interop",
      reason: "Classical import formats.",
      packages: [],
    },
    { id: "sigstore", reason: "External attestation.", packages: [] },
    { id: "webauthn", reason: "Passkeys stay classical.", packages: [] },
    ...extra,
  ];
}

function bill(algorithms, exceptionRows = exceptions()) {
  return {
    header: {
      canonicalPath: CANONICAL,
      description: "Fixture inventory.",
    },
    algorithms,
    exceptions: exceptionRows,
  };
}

test("registry ids and statuses are the post-quantum table", () => {
  assert.deepEqual(
    REGISTRY.map((entry) => entry.id),
    [
      "x25519",
      "ml-kem-768",
      "x25519mlkem768",
      "ml-kem-1024",
      "secp256r1mlkem768",
      "secp384r1mlkem1024",
      "xchacha20-poly1305",
      "aes-256-gcm",
      "sha-256",
      "sha-384",
      "sha-512",
      "hkdf-sha-256",
      "hmac-sha-256",
      "argon2id",
      "pbkdf2-hmac-sha-256",
      "ed25519",
      "ml-dsa-65",
      "ml-dsa-87",
      "ecdsa-p256",
      "ecdsa-p384",
      "rsa-3072-min",
      "lms",
      "xmss",
      "webauthn-prf",
      "sigstore",
    ],
  );
  assert.deepEqual(STATUSES, [
    "keep",
    "hybrid",
    "component",
    "replace",
    "external",
  ]);
  assert.equal(known("ml-kem-768").status, "component");
  assert.equal(known("ed25519").status, "component");
  assert.equal(known("ml-dsa-65").status, "component");
  assert.equal(known("x25519mlkem768").status, "hybrid");
  assert.equal(known("x25519").status, "replace");
  assert.equal(new Set(REGISTRY.map((entry) => entry.id)).size, REGISTRY.length);
});

test("crypto package names are recognized and ordinary crates are not", () => {
  for (const name of [
    "ring",
    "rustls",
    "ed25519-dalek",
    "aws-lc-rs",
    "argon2",
    "chacha20poly1305",
    "jsonwebtoken",
    "jwa",
    "jws",
    "des.js",
    "js-md4",
    "ghash",
    "http_ece",
    "subtle",
    "x-wing",
    "@noble/post-quantum",
    "noble-post-quantum-patched",
    "@simplewebauthn/server",
    "@sigstore/sign",
  ]) {
    assert.equal(isCryptoPackage(name), true, name);
  }
  assert.equal(isCryptoPackage("serde"), false);
  assert.equal(isCryptoPackage("react"), false);
});

test("a named package is allowed and a new crypto package fails", () => {
  const clean = checkBill({
    cbom: bill([row("sha-256", ["cargo:sha2", "npm:jose"])]),
    cargoText: 'name = "sha2"\nname = "serde"\n',
    npmText: '{"packages":{"node_modules/jose":{"name":"jose"}}}\n',
  });
  assert.deepEqual(clean, []);

  const cargoMiss = checkBill({
    cbom: bill([row("sha-256", ["cargo:sha2"])]),
    cargoText: 'name = "sha2"\nname = "ring"\n',
    npmText: EMPTY_NPM,
  });
  assert.deepEqual(cargoMiss, ["cargo:ring is not in the CBOM allowlist"]);

  const npmMiss = checkBill({
    cbom: bill([row("sha-256")]),
    cargoText: "",
    npmText: '{"packages":{"node_modules/@noble/hashes":{}}}\n',
  });
  assert.deepEqual(npmMiss, [
    "npm:@noble/hashes is not in the CBOM allowlist",
  ]);
});

test("an exception package is on the allowlist", () => {
  const cbom = bill(
    [row("xchacha20-poly1305")],
    exceptions([
      {
        id: "non-registry-primitives",
        reason: "Already linked, not a registry id.",
        packages: ["cargo:twofish"],
      },
    ]),
  );
  assert.equal(allowlist(cbom).has("cargo:twofish"), true);
  assert.deepEqual(
    checkBill({
      cbom,
      cargoText: 'name = "twofish"\n',
      npmText: EMPTY_NPM,
    }),
    [],
  );
});

test("structural checks reject a bad bill", () => {
  const duplicate = bill([row("sha-256"), row("sha-256")]);
  assert.ok(
    checkBill({ cbom: duplicate, cargoText: "", npmText: EMPTY_NPM }).includes(
      "duplicate id sha-256",
    ),
  );

  const badStatus = bill([
    { ...row("x25519"), status: "keep" },
  ]);
  assert.ok(
    checkBill({
      cbom: badStatus,
      cargoText: "",
      npmText: EMPTY_NPM,
    }).some((error) => error.includes("status does not match the registry")),
  );

  const unknown = bill([
    {
      id: "rot13",
      primitive: "cipher",
      status: "keep",
      callers: ["crates/audit"],
    },
  ]);
  assert.ok(
    checkBill({ cbom: unknown, cargoText: "", npmText: EMPTY_NPM }).some(
      (error) => error.includes("id is not a registry id"),
    ),
  );

  const notEnum = bill([{ ...row("sha-256"), status: "later" }]);
  assert.ok(
    checkBill({ cbom: notEnum, cargoText: "", npmText: EMPTY_NPM }).some(
      (error) => error.includes("status is not allowed"),
    ),
  );

  const noCallers = bill([{ ...row("sha-256"), callers: [] }]);
  assert.ok(
    checkBill({ cbom: noCallers, cargoText: "", npmText: EMPTY_NPM }).some(
      (error) => error.includes("callers"),
    ),
  );

  const dropped = bill([row("sha-256")], exceptions().slice(1));
  assert.ok(
    checkBill({ cbom: dropped, cargoText: "", npmText: EMPTY_NPM }).includes(
      "missing documented exception bitwarden-interop",
    ),
  );
});

test("component is a legal status when the registry says so", () => {
  const errors = checkBill({
    cbom: bill([row("ml-kem-768", ["cargo:ml-kem"])]),
    cargoText: 'name = "ml-kem"\n',
    npmText: EMPTY_NPM,
  });
  assert.deepEqual(errors, []);
});

test("the committed bill matches both lockfiles", () => {
  const errors = checkRoot(repoRootFromGate());
  assert.deepEqual(errors, [], errors.join("\n"));
});

test("the committed bill covers in-tree registry rows and named dependencies", () => {
  const root = repoRootFromGate();
  const cbom = JSON.parse(readFileSync(join(root, CANONICAL), "utf8"));
  assert.equal(cbom.header.canonicalPath, CANONICAL);
  const ids = cbom.algorithms.map((entry) => entry.id);
  assert.deepEqual(new Set(ids).size, ids.length);
  for (const id of [
    "x25519",
    "ml-kem-768",
    "x25519mlkem768",
    "xchacha20-poly1305",
    "aes-256-gcm",
    "sha-256",
    "sha-384",
    "sha-512",
    "hkdf-sha-256",
    "hmac-sha-256",
    "argon2id",
    "pbkdf2-hmac-sha-256",
    "ed25519",
    "ecdsa-p256",
    "ecdsa-p384",
    "rsa-3072-min",
    "webauthn-prf",
    "sigstore",
  ]) {
    assert.ok(ids.includes(id), id);
    const entry = cbom.algorithms.find((row) => row.id === id);
    assert.equal(entry.status, known(id).status, id);
    assert.equal(entry.primitive, known(id).primitive, id);
    assert.ok(entry.callers.length > 0, id);
  }
  const refs = allowlist(cbom);
  for (const ref of [
    "cargo:ring",
    "cargo:rustls",
    "cargo:ed25519-dalek",
    "cargo:aws-lc-rs",
    "cargo:argon2",
    "cargo:chacha20poly1305",
    "cargo:jsonwebtoken",
    "npm:jsonwebtoken",
    "npm:jwa",
    "npm:jws",
    "cargo:subtle",
    "cargo:ghash",
  ]) {
    assert.equal(refs.has(ref), true, ref);
  }
  for (const id of REQUIRED_EXCEPTIONS) {
    assert.ok(cbom.exceptions.some((entry) => entry.id === id), id);
  }
});

test("the gate prints usage and accepts the repository", () => {
  const help = spawnSync(process.execPath, [GATE, "--help"], {
    encoding: "utf8",
  });
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /usage: crypto-cbom-gate/);
  assert.match(help.stdout, /spec\/crypto\/cbom\.json/);

  const bad = spawnSync(process.execPath, [GATE, "--nope"], { encoding: "utf8" });
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /usage: crypto-cbom-gate/);

  const live = spawnSync(process.execPath, [GATE], {
    encoding: "utf8",
    cwd: repoRootFromGate(),
  });
  assert.equal(live.status, 0, live.stderr);
  assert.match(live.stdout, /crypto cbom: CLEAN/);
});
