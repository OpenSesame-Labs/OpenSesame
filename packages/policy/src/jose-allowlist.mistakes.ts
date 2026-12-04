/**
 * Mistakes the type checker must keep refusing (ADR 0178, ADR 0229).
 *
 * A verifier takes a `JoseAlgAllowlist`. A boolean, a raw string list, and
 * the name `none` are not that policy. `tsc` fails the build if one of these
 * starts to compile. Nothing in this file runs.
 */

import { type JoseAlgAllowlist, joseAlgAllowlist } from "./jose-allowlist.js";

function verifyJose(token: string, allowlist: JoseAlgAllowlist): string {
  return `${token}:${allowlist.algorithms().join(",")}`;
}

export function joseAllowlistMistakes(token: string): void {
  // @ts-expect-error a boolean is not an allowlist
  verifyJose(token, true);
  // @ts-expect-error a raw string list is not an allowlist
  verifyJose(token, ["ES256"]);
  // @ts-expect-error "none" is not a JoseAlg, so it cannot be permitted
  joseAlgAllowlist(["none"]);
}
