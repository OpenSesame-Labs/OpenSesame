/**
 * The site broker's stored records, as data (ADR 0034): the consent list and
 * the domain policy, the parsers every stored copy goes through, and the
 * domain normaliser both use. Pure: no storage, no page. Split from
 * `site-broker.ts` so travel (ADR 0143) reads a bundle's records exactly as
 * the broker would.
 */

import {
  type BoundaryValue,
  isJsonObject,
  isString,
  overlapCast,
} from "@opensesame/os-domain";
import { decodeJwtEnvelope } from "@opensesame/sdk-browser";

/**
 * Base key names — read and written through the active project's scope, so
 * each project keeps its own approved-site list and domain policy.
 */
export const CONSENTS_KEY = "site-broker.consents.v1";
export const POLICY_KEY = "site-broker.policy.v1";

/** Per-domain rule: whitelist allows, blacklist refuses. */
export type DomainEffect = "whitelist" | "blacklist";

export type DomainRule = {
  domain: string;
  effect: DomainEffect;
};

export type BrokerPolicy = {
  rules: DomainRule[];
};

export type SiteConsent = {
  origin: string;
  scopes: string[];
  approvedAt: string;
  lastUsedAt: string;
};

export function isSiteConsent(value: BoundaryValue): value is SiteConsent {
  return (
    isJsonObject(value) &&
    isString(value.origin) &&
    Array.isArray(value.scopes) &&
    value.scopes.every(isString) &&
    isString(value.approvedAt) &&
    isString(value.lastUsedAt)
  );
}

/** The consents in a stored record; anything malformed grants nothing. */
export function parseConsents(raw: string | null): SiteConsent[] {
  if (!raw) return [];
  try {
    const parsed: BoundaryValue = JSON.parse(raw);
    if (!isJsonObject(parsed) || !Array.isArray(parsed.consents)) return [];
    return parsed.consents.filter(isSiteConsent);
  } catch {
    return [];
  }
}

export function parseBrokerPolicy(raw: string | null): BrokerPolicy {
  if (!raw) return { rules: [] };
  try {
    const parsed = overlapCast(JSON.parse(raw));

    if (Array.isArray(parsed.rules)) {
      const rules = parsed.rules
        .map((row) => normalizeRule(row))
        .filter((row): row is DomainRule => row !== null);
      return { rules: sortRules(rules) };
    }

    // Migrate global listMode + domains[] → per-row whitelist/blacklist.
    if (Array.isArray(parsed.domains)) {
      const effect: DomainEffect =
        parsed.listMode === "allowlist" ? "whitelist" : "blacklist";
      const rules = parsed.domains
        .filter((d): d is string => isString(d))
        .map((d) => normalizeDomainEntry(d))
        .filter((d): d is string => d !== null)
        .map((domain) => ({ domain, effect }));
      return { rules: sortRules(rules) };
    }

    return { rules: [] };
  } catch {
    return { rules: [] };
  }
}

function normalizeRule(row: BoundaryValue): DomainRule | null {
  if (!isJsonObject(row)) return null;
  const domainRaw = row.domain;
  const effectRaw = row.effect;
  if (!isString(domainRaw)) return null;
  const domain = normalizeDomainEntry(domainRaw);
  if (!domain) return null;
  const effect: DomainEffect =
    effectRaw === "blacklist" ? "blacklist" : "whitelist";
  return { domain, effect };
}

export function sortRules(rules: DomainRule[]): DomainRule[] {
  return [...rules].sort((a, b) => a.domain.localeCompare(b.domain));
}

/**
 * Normalise a domain list entry. Accepts origin URLs, host:port, or bare host.
 * Returns null when the input cannot be a useful match key.
 */
export function normalizeDomainEntry(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;

  if (trimmed.includes("://")) {
    try {
      const url = new URL(trimmed);
      if (url.pathname !== "/" && url.pathname !== "") return null;
      if (url.search || url.hash) return null;
      return url.origin.toLowerCase();
    } catch {
      return null;
    }
  }

  if (trimmed.includes("/") || trimmed.includes("?") || trimmed.includes("#")) {
    return null;
  }
  if (trimmed.startsWith(".") || trimmed.endsWith(".")) return null;
  return trimmed;
}

/** What every sign-in carries, and says nothing about the person but who it is. */
const PROTOCOL_CLAIMS = new Set(
  "iss sub aud exp iat nbf jti sid azp nonce auth_time acr amr at_hash c_hash s_hash pairwise_sub".split(
    " ",
  ),
);
/** The scope each claim about a person is asked for under. */
const CLAIM_SCOPES = new Map(
  Object.entries({
    profile:
      "name given_name family_name middle_name nickname preferred_username profile picture website gender birthdate zoneinfo locale updated_at",
    email: "email email_verified",
    phone: "phone_number phone_number_verified",
    address: "address",
  }).flatMap(([scope, claims]) =>
    claims.split(" ").map((claim) => [claim, scope] as const),
  ),
);

type Released = { idToken: string } & Partial<
  Record<"name" | "picture" | "email", string | undefined>
>;

function claimNames(identity: Released): string[] {
  try {
    return Object.keys(decodeJwtEnvelope(identity.idToken).claims);
  } catch {
    // Not one this page can read. The session knows what it was told.
    const { name, picture, email } = identity;
    return Object.entries({ name, picture, email })
      .filter(([, value]) => Boolean(value))
      .map(([claim]) => claim);
  }
}

/**
 * Everything a site learns when this sign-in is released to it: what it asked
 * for, and what the assertion carries besides. The assertion goes out as it
 * was issued, so a site that asked for less still receives all of it.
 */
export function releasedScope(scope: string, identity: Released): string {
  const names = new Set(["openid", ...scope.split(/\s+/).filter(Boolean)]);
  for (const claim of claimNames(identity))
    if (!PROTOCOL_CLAIMS.has(claim))
      names.add(CLAIM_SCOPES.get(claim) ?? claim);
  return [...names].join(" ");
}
