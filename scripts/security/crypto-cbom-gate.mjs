#!/usr/bin/env node
/**
 * Cryptographic bill of materials gate.
 *
 * Canonical inventory: spec/crypto/cbom.json
 * (header.canonicalPath in that file). Algorithm ids and statuses are the
 * post-quantum registry. A crypto package in Cargo.lock or package-lock.json
 * must be named on a row or on a documented exception (Bitwarden interop,
 * Sigstore, WebAuthn, and primitives the registry does not name).
 *
 *   node scripts/security/crypto-cbom-gate.mjs
 *   node scripts/security/crypto-cbom-gate.mjs --root DIR
 *   node scripts/security/crypto-cbom-gate.mjs --help
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const CANONICAL = "spec/crypto/cbom.json";
export const STATUSES = Object.freeze([
  "keep",
  "hybrid",
  "component",
  "replace",
  "external",
]);
export const REQUIRED_EXCEPTIONS = Object.freeze([
  "bitwarden-interop",
  "sigstore",
  "webauthn",
]);

/** §3 registry. An id missing from this list is not a legal CBOM id. */
export const REGISTRY = Object.freeze([
  ["x25519", "ECDH", "replace"],
  ["ml-kem-768", "ML-KEM (FIPS 203)", "component"],
  ["x25519mlkem768", "Hybrid KEM", "hybrid"],
  ["ml-kem-1024", "ML-KEM (FIPS 203)", "external"],
  ["secp256r1mlkem768", "Hybrid KEM", "external"],
  ["secp384r1mlkem1024", "Hybrid KEM", "external"],
  ["xchacha20-poly1305", "AEAD", "keep"],
  ["aes-256-gcm", "AEAD", "keep"],
  ["sha-256", "Hash", "keep"],
  ["sha-384", "Hash", "keep"],
  ["sha-512", "Hash", "keep"],
  ["hkdf-sha-256", "KDF", "keep"],
  ["hmac-sha-256", "MAC", "keep"],
  ["argon2id", "Password KDF", "keep"],
  ["pbkdf2-hmac-sha-256", "Password KDF", "keep"],
  ["ed25519", "Signature", "component"],
  ["ml-dsa-65", "ML-DSA (FIPS 204)", "component"],
  ["ml-dsa-87", "ML-DSA (FIPS 204)", "external"],
  ["ecdsa-p256", "ECDSA", "replace"],
  ["ecdsa-p384", "ECDSA", "external"],
  ["rsa-3072-min", "RSA", "external"],
  ["lms", "Stateful hash signature", "external"],
  ["xmss", "Stateful hash signature", "external"],
  ["webauthn-prf", "PRF → HKDF KEK", "keep"],
  ["sigstore", "Release attestation", "external"],
].map(([id, primitive, status]) => Object.freeze({ id, primitive, status })));

const STATUS_SET = new Set(STATUSES);
const REGISTRY_BY_ID = new Map(REGISTRY.map((row) => [row.id, row]));
const PACKAGE_REF = /^(cargo|npm):(\S+)$/u;

const USAGE = `usage: crypto-cbom-gate.mjs [--help] [--root DIR]

Validates ${CANONICAL} (unique ids, registry id, status, callers) and fails
when Cargo.lock or package-lock.json adds a crypto package the bill does not name.`;

const EXACT = new Set(
  `aead aes aes-gcm aes-gcm-siv age age-core age-encryption argon2 aws-lc-rs
aws-lc-sys bcrypt bcrypt-pbkdf bcryptjs blake2 blake2b_simd blake3
block-modes block-padding boring chacha20 chacha20poly1305 cipher crypto-bigint
crypto_box crypto_secretbox curve25519-dalek des des.js digest dilithium ecdsa
ecdsa-sig-formatter ed25519 ed25519-dalek elliptic elliptic-curve fast-sha256
fiat-crypto ghash hash-wasm hkdf hmac hpke http_ece hyper-rustls jose js-md4
jsonwebtoken jwa jws k256 keccak kem kyber libsodium md-5 ml-dsa ml-kem
module-lattice node-forge openssl openssl-sys oqs-sys ox p256 p384 p521
password-hash pbkdf2 pkcs12 pkcs5 pkcs8 pkijs poly1305 pqcrypto rand_chacha rc2
rcgen ring rsa rust-argon2 rustls rustls-webpki salsa20 scrypt secp256k1 sha1
sha1_smol sha2 sha3 shake signature sigstore sodium-native subtle
tiny-secp256k1 tokio-rustls turboshake tweetnacl twofish universal-hash viem
x-wing x25519-dalek x509-cert x509-parser xchacha20 xml-crypto xml-encryption
xmldsigjs xsalsa20
@peculiar/asn1-ecc @peculiar/asn1-rsa @peculiar/asn1-x509-post-quantum
@peculiar/x509 @scure/bip32 @scure/bip39`
    .split(/\s+/u)
    .filter(Boolean),
);

const PREFIXES = [
  /^@noble\/[^/]+$/u,
  /^@peculiar\/[^/]+$/u,
  /^@simplewebauthn\/[^/]+$/u,
  /^@sigstore\/[^/]+$/u,
  /^noble-post-quantum/u,
  /^pqcrypto(?:-|$)/u,
  /^libcrux-/u,
  /^ml-dsa(?:-|$)/u,
  /^ml-kem(?:-|$)/u,
];

/** True when this lockfile package name introduces a cryptographic primitive. */
export function isCryptoPackage(name) {
  return EXACT.has(name) || PREFIXES.some((pattern) => pattern.test(name));
}

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function packageRef(value, where, errors) {
  if (typeof value !== "string" || !PACKAGE_REF.test(value)) {
    errors.push(`${where}: package must be cargo:<name> or npm:<name>`);
    return null;
  }
  return value;
}

function validateAlgorithm(row, index, errors) {
  const where = `algorithms[${index}]`;
  if (!isObject(row)) {
    errors.push(`${where}: expected an object`);
    return;
  }
  const known = REGISTRY_BY_ID.get(row.id);
  if (typeof row.id !== "string" || !known) {
    errors.push(`${where}: id is not a registry id`);
  }
  if (!STATUS_SET.has(row.status)) {
    errors.push(`${where}: status is not allowed`);
  } else if (known && row.status !== known.status) {
    errors.push(`${where}: status does not match the registry`);
  }
  if (known && row.primitive !== known.primitive) {
    errors.push(`${where}: primitive does not match the registry`);
  }
  const callers = row.callers;
  const callersOk =
    Array.isArray(callers) &&
    callers.length > 0 &&
    callers.every(
      (caller) =>
        typeof caller === "string" &&
        caller.length > 0 &&
        !caller.startsWith("/") &&
        !caller.includes(".."),
    );
  if (!callersOk) {
    errors.push(
      `${where}: callers must be repo-relative paths or package names`,
    );
  }
  if (row.packages !== undefined && !Array.isArray(row.packages)) {
    errors.push(`${where}: packages must be an array`);
  }
  if (row.notes !== undefined && typeof row.notes !== "string") {
    errors.push(`${where}: notes must be a string`);
  }
}

function validateExceptions(list, errors) {
  if (!Array.isArray(list)) {
    errors.push("exceptions must be an array");
    return;
  }
  const seen = new Set();
  for (const row of list) {
    if (!isObject(row) || typeof row.id !== "string" || row.id.length === 0) {
      errors.push("exception missing id");
      continue;
    }
    if (seen.has(row.id)) errors.push(`duplicate exception ${row.id}`);
    seen.add(row.id);
    if (typeof row.reason !== "string" || row.reason.length === 0) {
      errors.push(`exception ${row.id}: reason is required`);
    }
    if (!Array.isArray(row.packages)) {
      errors.push(`exception ${row.id}: packages must be an array`);
    }
  }
  for (const id of REQUIRED_EXCEPTIONS) {
    if (!seen.has(id)) errors.push(`missing documented exception ${id}`);
  }
}

function validateDocument(cbom, errors) {
  if (!isObject(cbom)) {
    errors.push("CBOM must be an object");
    return;
  }
  if (!isObject(cbom.header) || cbom.header.canonicalPath !== CANONICAL) {
    errors.push(`header.canonicalPath must be ${CANONICAL}`);
  }
  if (typeof cbom.header?.description !== "string") {
    errors.push("header.description must document this inventory");
  }
  if (!Array.isArray(cbom.algorithms)) {
    errors.push("algorithms must be an array");
    return;
  }
  const seen = new Set();
  for (let index = 0; index < cbom.algorithms.length; index += 1) {
    const row = cbom.algorithms[index];
    if (isObject(row) && typeof row.id === "string") {
      if (seen.has(row.id)) errors.push(`duplicate id ${row.id}`);
      seen.add(row.id);
    }
    validateAlgorithm(row, index, errors);
  }
  validateExceptions(cbom.exceptions, errors);
}

function collectRefs(list, where, errors) {
  if (!Array.isArray(list)) return [];
  const refs = [];
  for (const value of list) {
    const ref = packageRef(value, where, errors);
    if (ref) refs.push(ref);
  }
  return refs;
}

/** cargo:<name> and npm:<name> refs named by the bill and its exceptions. */
export function allowlist(cbom, errors = []) {
  const allowed = new Set();
  if (!isObject(cbom)) return allowed;
  const algorithms = Array.isArray(cbom.algorithms) ? cbom.algorithms : [];
  for (let index = 0; index < algorithms.length; index += 1) {
    const row = algorithms[index];
    if (!isObject(row)) continue;
    for (const ref of collectRefs(
      row.packages,
      `algorithms[${index}]`,
      errors,
    )) {
      allowed.add(ref);
    }
  }
  const exceptions = Array.isArray(cbom.exceptions) ? cbom.exceptions : [];
  for (const row of exceptions) {
    if (!isObject(row)) continue;
    for (const ref of collectRefs(
      row.packages,
      `exception ${row.id ?? "?"}`,
      errors,
    )) {
      allowed.add(ref);
    }
  }
  return allowed;
}

/** Package names declared in a Cargo.lock. */
export function cargoNames(text) {
  return new Set([...text.matchAll(/^name = "([^"]+)"/gmu)].map((m) => m[1]));
}

/** Package names declared in a package-lock.json packages map. */
export function npmNames(text, errors) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    errors.push("package-lock.json is not JSON");
    return new Set();
  }
  const packages = isObject(parsed?.packages) ? parsed.packages : null;
  if (!packages) {
    errors.push("package-lock.json has no packages map");
    return new Set();
  }
  const names = new Set();
  for (const [key, meta] of Object.entries(packages)) {
    if (!key) continue;
    if (isObject(meta) && typeof meta.name === "string" && meta.name) {
      names.add(meta.name);
    }
    const segment = key.split("node_modules/").at(-1);
    if (segment) names.add(segment);
  }
  return names;
}

function unexpected(names, ecosystem, allowed, errors) {
  for (const name of [...names].sort()) {
    if (!isCryptoPackage(name)) continue;
    const ref = `${ecosystem}:${name}`;
    if (!allowed.has(ref)) errors.push(`${ref} is not in the CBOM allowlist`);
  }
}

/**
 * @param {{ cbom: unknown, cargoText: string, npmText: string }} input
 * @returns {string[]} empty when the bill matches the registry and both lockfiles
 */
export function checkBill(input) {
  const errors = [];
  validateDocument(input.cbom, errors);
  const allowed = allowlist(input.cbom, errors);
  unexpected(cargoNames(input.cargoText), "cargo", allowed, errors);
  unexpected(npmNames(input.npmText, errors), "npm", allowed, errors);
  return errors;
}

export function repoRootFromGate() {
  return resolve(dirname(fileURLToPath(import.meta.url)), "../..");
}

/** @returns {string[]} */
export function checkRoot(root) {
  const read = (rel) => readFileSync(join(root, rel), "utf8");
  let cbom;
  try {
    cbom = JSON.parse(read(CANONICAL));
  } catch {
    return [`${CANONICAL} is not JSON`];
  }
  return checkBill({
    cbom,
    cargoText: read("Cargo.lock"),
    npmText: read("package-lock.json"),
  });
}

function rootFromArgs(args) {
  if (args.length === 0) return repoRootFromGate();
  if (args.length === 2 && args[0] === "--root") return resolve(args[1]);
  throw new Error(USAGE);
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    console.log(USAGE);
    return;
  }
  try {
    const errors = checkRoot(rootFromArgs(args));
    if (errors.length === 0) {
      console.log("crypto cbom: CLEAN");
      return;
    }
    console.error("crypto cbom: FAIL");
    for (const error of errors) console.error(error);
    process.exitCode = 1;
  } catch (error) {
    const message = error instanceof Error ? error.message : "crypto cbom failed";
    console.error(`crypto cbom: FAIL\n${message}`);
    process.exitCode = 1;
  }
}

const entry = process.argv[1];
if (entry && resolve(entry) === fileURLToPath(import.meta.url)) main();
