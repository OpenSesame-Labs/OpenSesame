//! Workload OIDC verification (ADR 0229).
//!
//! A workload presents the token its platform minted for it (GitHub Actions,
//! a Vercel Function, any OIDC issuer an owner configured). The token is
//! checked against the one workload identity it names: exact issuer, exact
//! audience, the identity's subject rule, signature by a key the issuer
//! publishes, and a short validity window. The issuer comes from the stored
//! row, never from the token, so a token cannot choose who verifies it.
//!
//! Keys are fetched from the issuer's own discovery document, cached per
//! issuer, and refetched at most once per [`REFETCH_FLOOR`] when a token
//! names a key the cache lacks (issuers rotate keys).

use std::collections::{BTreeMap, HashMap};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use jsonwebtoken::{decode, decode_header, jwk::JwkSet, Algorithm, DecodingKey, Validation};
use opensesame_connection_broker::WorkloadIdentity;
use serde::Deserialize;

const MAX_TOKEN_BYTES: usize = 8192;
const MAX_DOCUMENT_BYTES: usize = 64 * 1024;
const KEYS_TTL: Duration = Duration::from_secs(600);
const REFETCH_FLOOR: Duration = Duration::from_secs(30);
const LEEWAY_SECONDS: u64 = 30;
/// Longest token lifetime accepted. Platform tokens live minutes to an hour.
const MAX_LIFETIME_SECONDS: i64 = 2 * 3600;

/// Every failure is this one value: the caller learns nothing about which
/// check refused it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Refused;

#[derive(Debug, Clone, Deserialize)]
pub struct WorkloadClaims {
    pub sub: String,
    pub iat: i64,
    pub exp: i64,
}

struct IssuerKeys {
    keys: BTreeMap<String, (Algorithm, DecodingKey)>,
    fetched: Instant,
}

#[derive(Default)]
struct Cache {
    issuers: HashMap<String, IssuerKeys>,
}

fn cache() -> &'static Mutex<Cache> {
    static CACHE: OnceLock<Mutex<Cache>> = OnceLock::new();
    CACHE.get_or_init(Mutex::default)
}

/// Fetch a small JSON document over a client pinned to public addresses: an
/// owner-configured issuer cannot point the Host at its own network.
async fn fetch_json<T: for<'de> Deserialize<'de>>(url: &str, loopback: bool) -> Result<T, Refused> {
    let client = opensesame_connection_broker::workload::issuer_client(url, loopback)
        .await
        .map_err(|_| Refused)?;
    let response = client.get(url).send().await.map_err(|_| Refused)?;
    if !response.status().is_success()
        || response
            .content_length()
            .is_some_and(|length| length > MAX_DOCUMENT_BYTES as u64)
    {
        return Err(Refused);
    }
    let bytes = response.bytes().await.map_err(|_| Refused)?;
    if bytes.len() > MAX_DOCUMENT_BYTES {
        return Err(Refused);
    }
    serde_json::from_slice(&bytes).map_err(|_| Refused)
}

#[derive(Deserialize)]
struct Discovery {
    issuer: String,
    jwks_uri: String,
}

fn same_origin(a: &url::Url, b: &url::Url) -> bool {
    a.scheme() == b.scheme()
        && a.host_str() == b.host_str()
        && a.port_or_known_default() == b.port_or_known_default()
}

/// Public signing keys only: RSA for RS256, P-256 for ES256. Anything else in
/// the set — private members, other curves, encryption keys — is skipped.
fn usable_keys(set: JwkSet) -> BTreeMap<String, (Algorithm, DecodingKey)> {
    use jsonwebtoken::jwk::{AlgorithmParameters, PublicKeyUse};
    let mut keys = BTreeMap::new();
    for jwk in set.keys {
        let Some(kid) = jwk.common.key_id.clone().filter(|kid| kid.len() <= 256) else {
            continue;
        };
        if matches!(jwk.common.public_key_use, Some(ref usage) if *usage != PublicKeyUse::Signature)
        {
            continue;
        }
        let algorithm = match &jwk.algorithm {
            AlgorithmParameters::RSA(_) => Algorithm::RS256,
            AlgorithmParameters::EllipticCurve(_)
                if opensesame_proof::assert_proof_key_strength(&jwk).is_ok() =>
            {
                Algorithm::ES256
            }
            _ => continue,
        };
        if let Ok(key) = DecodingKey::from_jwk(&jwk) {
            keys.insert(kid, (algorithm, key));
        }
    }
    keys
}

async fn fetch_keys(
    issuer: &str,
    loopback: bool,
) -> Result<BTreeMap<String, (Algorithm, DecodingKey)>, Refused> {
    let issuer_url = url::Url::parse(issuer).map_err(|_| Refused)?;
    let document: Discovery = fetch_json(
        &format!("{issuer}/.well-known/openid-configuration"),
        loopback,
    )
    .await?;
    let jwks_url = url::Url::parse(&document.jwks_uri).map_err(|_| Refused)?;
    // The document must be this issuer's, and its keys must live with it.
    if document.issuer.trim_end_matches('/') != issuer || !same_origin(&issuer_url, &jwks_url) {
        return Err(Refused);
    }
    let set: JwkSet = fetch_json(jwks_url.as_str(), loopback).await?;
    Ok(usable_keys(set))
}

async fn key_for(
    issuer: &str,
    kid: &str,
    loopback: bool,
) -> Result<(Algorithm, DecodingKey), Refused> {
    let refetch = {
        let cache = cache().lock().map_err(|_| Refused)?;
        match cache.issuers.get(issuer) {
            Some(entry) if entry.fetched.elapsed() < KEYS_TTL => {
                if let Some(found) = entry.keys.get(kid) {
                    return Ok(found.clone());
                }
                entry.fetched.elapsed() >= REFETCH_FLOOR
            }
            _ => true,
        }
    };
    if !refetch {
        return Err(Refused);
    }
    let keys = fetch_keys(issuer, loopback).await?;
    let found = keys.get(kid).cloned();
    cache().lock().map_err(|_| Refused)?.issuers.insert(
        issuer.to_string(),
        IssuerKeys {
            keys,
            fetched: Instant::now(),
        },
    );
    found.ok_or(Refused)
}

/// Verify `token` as `workload`. `now` is Unix seconds. `loopback` admits a
/// plain-http loopback issuer and is true only outside production safeguards.
///
/// # Errors
///
/// [`Refused`] for any failure, whichever check it was.
pub async fn verify(
    workload: &WorkloadIdentity,
    token: &str,
    now: i64,
    loopback: bool,
) -> Result<WorkloadClaims, Refused> {
    if token.is_empty() || token.len() > MAX_TOKEN_BYTES {
        return Err(Refused);
    }
    let header = decode_header(token).map_err(|_| Refused)?;
    if !matches!(header.alg, Algorithm::RS256 | Algorithm::ES256) {
        return Err(Refused);
    }
    let kid = header.kid.ok_or(Refused)?;
    let (algorithm, key) = key_for(&workload.issuer, &kid, loopback).await?;
    if algorithm != header.alg {
        return Err(Refused);
    }
    let mut policy = Validation::new(algorithm);
    policy.set_issuer(&[&workload.issuer]);
    policy.set_audience(&[&workload.audience]);
    policy.set_required_spec_claims(&["exp", "iat", "iss", "aud", "sub"]);
    policy.leeway = LEEWAY_SECONDS;
    policy.validate_nbf = true;
    let claims = decode::<WorkloadClaims>(token, &key, &policy)
        .map_err(|_| Refused)?
        .claims;
    let leeway = LEEWAY_SECONDS as i64;
    if claims.iat > now + leeway
        || claims.exp <= now - leeway
        || claims.exp - claims.iat > MAX_LIFETIME_SECONDS
        || !workload.subject_matches(&claims.sub)
    {
        return Err(Refused);
    }
    Ok(claims)
}

#[cfg(test)]
#[path = "workload_oidc_tests.rs"]
pub(crate) mod tests;
