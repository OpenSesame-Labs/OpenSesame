/**
 * JOSE `alg` allowlist for Identity-plane JWT and DPoP verification (ADR 0229).
 *
 * The verifier takes this object. A boolean and a raw string list are different
 * types, so a call site cannot swap in a flag. `none`, the empty set, and any
 * name outside {@link JOSE_ALGS} cannot be constructed. No algorithm is added
 * here until it is registered and already accepted by a reviewed verifier.
 */

export const JOSE_ALGS = [
  "ES256",
  "EdDSA",
  "Ed25519",
  "RS256",
  "PS256",
] as const;

export type JoseAlg = (typeof JOSE_ALGS)[number];

const JOSE_ALG_SET: ReadonlySet<string> = new Set(JOSE_ALGS);

export type JoseAlgRejectReason = "none" | "empty" | "unknown";

export class JoseAlgRejected extends Error {
  readonly reason: JoseAlgRejectReason;
  readonly alg?: string;

  constructor(reason: JoseAlgRejectReason, alg?: string) {
    const message =
      reason === "empty"
        ? "JOSE alg allowlist is empty."
        : `JOSE alg "${alg ?? ""}" is not an allowlist member.`;
    super(message);
    this.name = "JoseAlgRejected";
    this.reason = reason;
    if (alg !== undefined) this.alg = alg;
  }
}

function isJoseAlg(value: string): value is JoseAlg {
  return JOSE_ALG_SET.has(value);
}

/**
 * Closed set of `alg` values one verifier will accept.
 *
 * Construct with {@link joseAlgAllowlist} or {@link JoseAlgAllowlist.permit}
 * when the names are already `JoseAlg`, and with {@link parseJoseAlgAllowlist}
 * when they come from JSON.
 */
export class JoseAlgAllowlist {
  readonly #algorithms: readonly JoseAlg[];

  private constructor(algorithms: readonly JoseAlg[]) {
    this.#algorithms = algorithms;
  }

  static #from(algorithms: readonly string[]): JoseAlgAllowlist {
    if (algorithms.length === 0) throw new JoseAlgRejected("empty");
    const unique: JoseAlg[] = [];
    for (const alg of algorithms) {
      if (alg === "none") throw new JoseAlgRejected("none", alg);
      if (!isJoseAlg(alg)) throw new JoseAlgRejected("unknown", alg);
      if (!unique.includes(alg)) unique.push(alg);
    }
    return new JoseAlgAllowlist(unique);
  }

  static permit(algorithms: readonly JoseAlg[]): JoseAlgAllowlist {
    return JoseAlgAllowlist.#from(algorithms);
  }

  /** JSON and other untyped names. `none`, empty, and unknown names throw. */
  static parse(raw: readonly string[]): JoseAlgAllowlist {
    return JoseAlgAllowlist.#from(raw);
  }

  /** False for a missing name, `none`, and any name that is not a member. */
  permits(alg: string | undefined | null): boolean {
    if (
      alg === undefined ||
      alg === null ||
      alg.length === 0 ||
      alg === "none"
    ) {
      return false;
    }
    return this.#algorithms.some((candidate) => candidate === alg);
  }

  /** Copy, in first-seen order, for `jose` `algorithms` and issuer `enabledJWA`. */
  algorithms(): readonly JoseAlg[] {
    return [...this.#algorithms];
  }
}

export function joseAlgAllowlist(
  algorithms: readonly JoseAlg[],
): JoseAlgAllowlist {
  return JoseAlgAllowlist.permit(algorithms);
}

/** Fail closed: `none`, empty, and unknown names throw {@link JoseAlgRejected}. */
export function parseJoseAlgAllowlist(
  raw: readonly string[],
): JoseAlgAllowlist {
  return JoseAlgAllowlist.parse(raw);
}

export type JoseAlgAdmission =
  | { ok: true; alg: JoseAlg }
  | { ok: false; reason: JoseAlgRejectReason };

/**
 * The single admission check a verifier runs before `jwtVerify`.
 * A missing name is `empty`. The literal `none` is `none`. Anything else
 * that this allowlist does not permit is `unknown`.
 */
export function admitJoseAlg(
  alg: string | undefined | null,
  allowlist: JoseAlgAllowlist,
): JoseAlgAdmission {
  if (allowlist.algorithms().length === 0) {
    return { ok: false, reason: "empty" };
  }
  if (alg === undefined || alg === null || alg.length === 0) {
    return { ok: false, reason: "empty" };
  }
  if (alg === "none") return { ok: false, reason: "none" };
  if (!allowlist.permits(alg) || !isJoseAlg(alg)) {
    return { ok: false, reason: "unknown" };
  }
  return { ok: true, alg };
}

/** DPoP proofs. Order matches the issuer library's current discovery default. */
export const DPOP_ALGS = joseAlgAllowlist(["ES256", "Ed25519", "EdDSA"]);

/** Org assertions and back-channel logout tokens. */
export const IDENTITY_JWT_ALGS = joseAlgAllowlist(["RS256", "ES256"]);

/** Provider ID-JAG. PS256 stays because that verifier already accepted it. */
export const ID_JAG_ALGS = joseAlgAllowlist(["ES256", "RS256", "PS256"]);

/** Service agent-identity assertions. */
export const SERVICE_ASSERTION_ALGS = joseAlgAllowlist(["ES256", "RS256"]);

/** Self-Issued ID Tokens. The key is P-256, so the preset is ES256 only. */
export const SIOP_ID_TOKEN_ALGS = joseAlgAllowlist(["ES256"]);

/**
 * `alg` values the issuer will advertise for DPoP, taken from `allowlist`
 * and closed under {@link DPOP_ALGS}. An empty intersection is not a policy.
 */
export function dpopSigningAlgValues(
  allowlist: JoseAlgAllowlist,
): readonly JoseAlg[] {
  const values = allowlist.algorithms().filter((alg) => DPOP_ALGS.permits(alg));
  if (values.length === 0) throw new JoseAlgRejected("empty");
  return values;
}
