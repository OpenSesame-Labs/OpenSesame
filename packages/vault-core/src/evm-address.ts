/**
 * EIP-55 checksum for an Ethereum address. Item formats and the wallet
 * field editor share one implementation.
 */
import { keccak_256 } from "@noble/hashes/sha3.js";

function hex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Mixed-case EIP-55 form. Accepts a 40-digit body or a `0x` address. */
export function checksumEvmAddress(value: string): string {
  const body = value.replace(/^0x/iu, "").toLowerCase();
  const hash = hex(keccak_256(new TextEncoder().encode(body)));
  let out = "0x";
  for (let index = 0; index < body.length; index += 1) {
    const char = body.charAt(index);
    const nibble = Number.parseInt(hash.charAt(index), 16);
    out += /[a-f]/u.test(char) && nibble >= 8 ? char.toUpperCase() : char;
  }
  return out;
}

/**
 * `0x` and 40 hex digits. All-lower and all-upper are accepted; mixed case
 * must equal the EIP-55 checksum.
 */
export function validEvmAddress(value: string): boolean {
  if (!/^0x[0-9a-fA-F]{40}$/u.test(value)) return false;
  const body = value.slice(2);
  if (body === body.toLowerCase() || body === body.toUpperCase()) return true;
  return checksumEvmAddress(body) === value;
}
