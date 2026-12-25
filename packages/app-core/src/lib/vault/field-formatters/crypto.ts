/**
 * Crypto-wallet public addresses. EVM addresses use the vault-core EIP-55
 * checksum. Other networks keep their alphabet; this layer does not invent
 * a checksum the platform parser does not already share.
 */
import { checksumEvmAddress, validEvmAddress } from "@opensesame/vault-core";
import {
  maskedFormatter,
  statusValidation,
  textAttributes,
  validInput,
} from "./generic.js";
import type { FieldFormatter, FieldValidation } from "./types.js";

function compact(value: string): string {
  return value.trim().replaceAll(/\s+/gu, "");
}

function evmBody(value: string): string {
  return value.replace(/^0x/iu, "").replaceAll(/[^0-9a-fA-F]/gu, "");
}

/** Hex after a `0x` prefix, or null when the remainder is not pure hex. */
function prefixedHex(body: string): string | null {
  if (!/^0x/iu.test(body)) return null;
  const rest = body.slice(2);
  if (!/^[0-9a-fA-F]*$/u.test(rest)) return null;
  return rest;
}

/**
 * EVM is 20 bytes. A `0x` prefix alone is not enough: a 32-byte key or hash
 * must not be sliced to 40 hex digits and accepted as an address.
 */
function looksLikeEvm(value: string): boolean {
  const body = compact(value);
  const hex = prefixedHex(body);
  if (hex !== null) return hex.length <= 40;
  if (/^0x/iu.test(body)) return evmBody(body).length <= 40;
  return /^[0-9a-fA-F]{40}$/u.test(body);
}

function canonicalAddress(value: string): string {
  const body = compact(value);
  if (looksLikeEvm(body)) {
    const hex = evmBody(body).toLowerCase();
    if (hex.length === 0) return "0x";
    return `0x${hex}`;
  }
  const bech32 = /^(?:bc1|tb1)/iu.test(body);
  const kept = body.replaceAll(/[^A-Za-z0-9]/gu, "").slice(0, 128);
  return bech32 ? kept.toLowerCase() : kept;
}

function formatAddress(canonical: string): string {
  if (/^0x[0-9a-f]{40}$/u.test(canonical)) return checksumEvmAddress(canonical);
  return canonical;
}

function validateAddress(value: string): FieldValidation {
  const body = compact(value);
  if (body.length === 0 || /^0x$/iu.test(body)) return validInput;
  const hex = prefixedHex(body);
  if (hex !== null && hex.length > 40) {
    return statusValidation(
      "invalid",
      "That address isn't a recognised shape.",
    );
  }
  if (looksLikeEvm(body)) {
    const digits = evmBody(body);
    if (digits.length < 40) return validInput;
    // Hex case is the typed case, so a wrong EIP-55 mix still fails.
    if (validEvmAddress(`0x${digits}`)) return validInput;
    return statusValidation("invalid", "The address checksum doesn't match.");
  }
  if (body.length < 26) return validInput;
  if (/^[A-Za-z0-9]{26,128}$/u.test(body)) return validInput;
  return statusValidation("invalid", "That address isn't a recognised shape.");
}

const evmMask = maskedFormatter({
  canonicalize: canonicalAddress,
  format: formatAddress,
  validate: () => validInput,
  inputAttributes: () => textAttributes("off"),
});

export const cryptoAddressFormatter: FieldFormatter = {
  canonicalize: evmMask.canonicalize,
  formatDisplay: evmMask.formatDisplay,
  applyEdit: evmMask.applyEdit,
  // The mask lowercases before its own check. Checksum uses the typed text.
  validate(value) {
    return validateAddress(value);
  },
  inputAttributes: evmMask.inputAttributes,
};
