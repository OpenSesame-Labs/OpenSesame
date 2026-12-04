import {
  type JsonObject,
  isJsonObject,
  isNumber,
  readString,
} from "@opensesame/os-domain";
import {
  type JoseAlg,
  type JoseAlgAllowlist,
  SERVICE_ASSERTION_ALGS,
  admitJoseAlg,
} from "@opensesame/policy";
import type { JWK } from "jose";
import { SignJWT, decodeProtectedHeader, importJWK, jwtVerify } from "jose";

type SignKey = Parameters<InstanceType<typeof SignJWT>["sign"]>[0];
type VerifyKey = CryptoKey | Uint8Array;

import { PROVIDER_ID_JAG_TYP, SERVICE_ASSERTION_TYP } from "./constants.js";
import { agentAuthError } from "./errors.js";

export interface ServiceAssertionClaims {
  iss: string;
  aud: string;
  sub: string;
  jti: string;
  iat: number;
  exp: number;
  resource?: string;
  scope?: string;
  os_reg: string;
  os_claimed: boolean;
  os_av: number;
  act?: { sub: string };
}

export interface ServiceAssertionKey {
  privateKey: SignKey;
  publicJwk: JWK;
  kid: string;
  alg: "ES256" | "RS256";
}

export interface IssueServiceAssertionInput {
  issuer: string;
  audience: string;
  registrationId: string;
  claimed: boolean;
  assertionVersion: number;
  scopes: readonly string[];
  expiresAt: Date;
  now?: Date;
  resource?: string;
  actSub?: string;
  jti?: string;
}

function randomJti(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function decodeHeader(jwt: string) {
  try {
    return decodeProtectedHeader(jwt);
  } catch {
    throw agentAuthError("invalid_grant", 400, "assertion is not a JWT");
  }
}

/**
 * Resource identifiers are compared with trailing slashes removed. The
 * published protected-resource metadata uses a slash while the assertion and
 * auth.md's exchange example use the bare URL; both name the same resource.
 */
function sameResource(left: string, right: string): boolean {
  const strip = (value: string) => {
    let end = value.length;
    while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1;
    return value.slice(0, end);
  };
  return strip(left) === strip(right);
}

export async function issueServiceAgentIdentityAssertion(
  key: ServiceAssertionKey,
  input: IssueServiceAssertionInput,
) {
  const now = input.now ?? new Date();
  const jti = input.jti ?? randomJti();
  const claims: ServiceAssertionClaims = {
    iss: input.issuer,
    aud: input.audience,
    sub: input.registrationId,
    jti,
    iat: Math.floor(now.getTime() / 1000),
    exp: Math.floor(input.expiresAt.getTime() / 1000),
    os_reg: input.registrationId,
    os_claimed: input.claimed,
    os_av: input.assertionVersion,
    scope: input.scopes.join(" "),
  };
  if (input.resource !== undefined) claims.resource = input.resource;
  if (input.actSub !== undefined) claims.act = { sub: input.actSub };

  const jwt = await new SignJWT({ ...claims })
    .setProtectedHeader({
      alg: key.alg,
      kid: key.kid,
      typ: SERVICE_ASSERTION_TYP,
    })
    .sign(key.privateKey);

  return { jwt, jti, claims };
}

export async function verifyServiceAgentIdentityAssertion(
  jwt: string,
  expected: {
    issuer: string;
    audience: string;
    resource?: string;
    allowlist?: JoseAlgAllowlist;
    getKey: (header: { kid?: string; alg?: string }) => Promise<VerifyKey>;
  },
): Promise<ServiceAssertionClaims> {
  const header = decodeHeader(jwt);
  if (header.typ === PROVIDER_ID_JAG_TYP) {
    throw agentAuthError(
      "invalid_grant",
      400,
      "provider ID-JAG is not a service identity assertion",
    );
  }
  if (header.typ !== SERVICE_ASSERTION_TYP) {
    throw agentAuthError("invalid_grant", 400, "unexpected assertion typ");
  }
  const allowlist = expected.allowlist ?? SERVICE_ASSERTION_ALGS;
  const algorithms = serviceAssertionAlgorithms(allowlist);
  const admitted = admitJoseAlg(header.alg, allowlist);
  if (!admitted.ok || !algorithms.includes(admitted.alg)) {
    throw agentAuthError("invalid_grant", 400, "rejected assertion algorithm");
  }

  const keyHeader: Parameters<typeof expected.getKey>[0] = {
    alg: admitted.alg,
  };
  if (header.kid) keyHeader.kid = header.kid;
  const key = await expected.getKey(keyHeader);
  const { payload } = await jwtVerify<JsonObject>(jwt, key, {
    issuer: expected.issuer,
    audience: expected.audience,
    algorithms: [...algorithms],
    requiredClaims: ["exp", "iat", "jti"],
    clockTolerance: 60,
  }).catch((err) => {
    if (err instanceof Error && err.name === "AgentAuthError") throw err;
    throw agentAuthError("invalid_grant", 400, "assertion verification failed");
  });

  const subject = readString(payload.sub);
  if (!subject?.startsWith("areg_")) {
    throw agentAuthError(
      "invalid_grant",
      400,
      "assertion subject is not a registration",
    );
  }
  const jti = readString(payload.jti);
  if (jti === undefined) {
    throw agentAuthError("invalid_grant", 400, "assertion missing jti");
  }
  if (payload.os_reg !== payload.sub) {
    throw agentAuthError(
      "invalid_grant",
      400,
      "assertion registration mismatch",
    );
  }
  const resource = readString(payload.resource);
  if (
    expected.resource !== undefined &&
    (resource === undefined || !sameResource(resource, expected.resource))
  ) {
    // A caller that names the resource it is redeeming for requires the
    // assertion to name that exact resource. A missing claim is not a wildcard.
    throw agentAuthError("invalid_grant", 400, "assertion resource mismatch");
  }

  const claims: ServiceAssertionClaims = {
    iss: String(payload.iss),
    aud: expected.audience,
    sub: subject,
    jti,
    iat: payload.iat ?? 0,
    exp: payload.exp ?? 0,
    os_reg: String(payload.os_reg),
    os_claimed: payload.os_claimed === true,
    os_av: isNumber(payload.os_av) ? payload.os_av : 0,
  };
  if (resource !== undefined) claims.resource = resource;
  const scope = readString(payload.scope);
  if (scope !== undefined) claims.scope = scope;
  if (isJsonObject(payload.act) && "sub" in payload.act) {
    claims.act = { sub: String(payload.act.sub) };
  }
  return claims;
}

function serviceAssertionAlgorithms(
  allowlist: JoseAlgAllowlist,
): readonly JoseAlg[] {
  return allowlist
    .algorithms()
    .filter((alg) => SERVICE_ASSERTION_ALGS.permits(alg));
}

export function peekAssertionTyp(jwt: string): string | undefined {
  try {
    return decodeHeader(jwt).typ;
  } catch {
    return undefined;
  }
}

export async function publicKeyFromJwk(jwk: JWK): Promise<VerifyKey> {
  return importJWK(jwk, jwk.alg);
}
